import base64
import gzip
import json

import numpy as np
import pytest
import SimpleITK as sitk

from backend import presentation
from backend.imaging import Volume, _bounds_ras, render_slice

# Storage orders a CT can arrive in: plain LPS, and the flipped x and y of the SlicerHeart sample.
DIRECTIONS = {
    "lps": (1, 0, 0, 0, 1, 0, 0, 0, 1),
    "ras": (-1, 0, 0, 0, -1, 0, 0, 0, 1),
}
SIZE = 60  # voxels of 1 mm along each side


def _volume(direction) -> Volume:
    """A cube of air centred on the origin, bright in the patient's right, anterior, superior corner."""
    matrix = np.array(direction, float).reshape(3, 3)
    origin = -matrix @ np.full(3, (SIZE - 1) / 2)
    k, j, i = np.indices((SIZE, SIZE, SIZE))
    x, y, z = np.moveaxis(np.stack([i, j, k], axis=-1) @ matrix.T + origin, -1, 0)
    # LPS physical space: the patient's right is -x, anterior is -y, superior is +z.
    array = np.where((-x > 10) & (-y > 10) & (z > 10), 1000, -1000).astype(np.int16)
    image = sitk.GetImageFromArray(array)
    image.SetDirection(direction)
    image.SetOrigin(tuple(origin))
    return Volume([image], _bounds_ras(image), 1.0)


def _marker_quadrant(image: np.ndarray) -> tuple[str, str]:
    rows, columns = np.nonzero(image[..., 0] > 100)
    return ("top" if rows.mean() < SIZE / 2 else "bottom", "left" if columns.mean() < SIZE / 2 else "right")


@pytest.mark.parametrize("direction", DIRECTIONS.values(), ids=DIRECTIONS.keys())
@pytest.mark.parametrize("view", ["axial", "coronal", "sagittal"])
def test_slices_follow_radiological_convention(direction, view):
    # Axial: anterior on top, the patient's right on the image left. Coronal: superior on top,
    # the patient's right on the left. Sagittal: superior on top, anterior on the left.
    volume = _volume(direction)
    axis = {"axial": 2, "coronal": 1, "sagittal": 0}[view]
    low, high = volume.bounds[:, axis]
    index = int((20 - low) / (high - low) * volume.slices[view])  # through the bright corner
    image = render_slice(volume, view, index, window="bone")
    assert image.shape[:2] == (SIZE, SIZE)
    assert _marker_quadrant(image) == ("top", "left")


def test_labels_are_drawn_in_their_structure_color():
    volume = _volume(DIRECTIONS["lps"])
    labels = sitk.Image(volume.frames[0].GetSize(), sitk.sitkUInt8)
    labels.CopyInformation(volume.frames[0])
    labels[20:40, 20:40, 20:40] = 46  # left ventricle
    red, green, blue = render_slice(volume, "axial", SIZE // 2, labels=labels)[SIZE // 2, SIZE // 2]
    assert red > green and red > blue
    hidden = render_slice(volume, "axial", SIZE // 2, labels=labels, keys={"aorta"})
    assert len(set(hidden[SIZE // 2, SIZE // 2])) == 1  # grey: the ventricle is left out


def test_presentation_volume_runs_right_anterior_superior(tmp_path):
    """The Heart Explorer slices the exported CT assuming x varies fastest and the index axes
    run towards the patient's right, anterior and superior."""
    for name, direction in DIRECTIONS.items():
        image = _volume(direction).frames[0]
        source = tmp_path / f"ct-{name}.nrrd"
        sitk.WriteImage(image, str(source))
        labels = sitk.Image(image.GetSize(), sitk.sitkUInt8)
        labels.CopyInformation(image)
        labels_path = tmp_path / f"labels-{name}.nii.gz"
        sitk.WriteImage(labels, str(labels_path))

        ct, _, meta = presentation._volumes(source, labels_path, 0, np.zeros(3))
        nx, ny, nz = meta["size"]
        voxels = np.frombuffer(gzip.decompress(base64.b64decode(ct)), np.uint8).reshape(nz, ny, nx)
        k, j, i = np.argwhere(voxels > 150).mean(axis=0)
        assert i > nx / 2 and j > ny / 2 and k > nz / 2, name


def test_presentation_volume_keeps_to_the_labelled_anatomy(tmp_path):
    """The exported CT covers the labelled structures plus a margin, not the whole field of view."""
    image = _volume(DIRECTIONS["lps"]).frames[0]
    source = tmp_path / "ct.nrrd"
    sitk.WriteImage(image, str(source))
    labels = sitk.Image(image.GetSize(), sitk.sitkUInt8)
    labels.CopyInformation(image)
    labels[25:35, 25:35, 25:35] = 46  # a 10 mm left ventricle in the middle of a 60 mm scan
    labels_path = tmp_path / "labels.nii.gz"
    sitk.WriteImage(labels, str(labels_path))

    _, _, meta = presentation._volumes(source, labels_path, 0, np.zeros(3))
    extent = np.array(meta["size"]) * meta["spacing_mm"]
    assert np.all(extent <= 10 + 2 * presentation.CROP_MARGIN_MM + 2)


def test_bundle_is_a_static_site_with_every_patient(tmp_path):
    """The first presentation sits in data/, the others under data/patients/, all listed."""
    folders = []
    for dataset_id, phases in (("first", 21), ("second", 1)):
        folder = tmp_path / dataset_id / "presentation"
        folder.mkdir(parents=True)
        for name in presentation.FILES:
            (folder / name).write_text("{}" if name.endswith(".json") else "data")
        (folder / "presentation.json").write_text(json.dumps({"title": dataset_id.title(), "phases": phases}))
        folders.append(folder)

    site = tmp_path / "site"
    patients = presentation.bundle("<title>Heart Explorer</title>", folders, site)
    assert [patient["base"] for patient in patients] == ["data/", "data/patients/second/"]
    assert (site / "data" / "ct.b64.txt").exists() and (site / "data" / "patients" / "second" / "ct.b64.txt").exists()
    assert json.loads((site / "data" / "patients.json").read_text())["patients"] == patients
    assert (site / "index.html").read_text().startswith("<!doctype html>")
    with pytest.raises(FileExistsError):
        presentation.bundle("", folders, site)
