import base64
import gzip
import json
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from itertools import product
from pathlib import Path

import nibabel as nib
import numpy as np
import SimpleITK as sitk
import torch

from .anatomy import STRUCTURES
from .findings import check_heart
from .glb import Part, write_glb
from .imaging import open_volume
from .motion import Motion, vertex_normals
from .occlusion import bake
from .showcase import write_showcase
from .scene import _clean_mask, _mesh

# The outer surface of the whole heart, for the realistic look; the chambers sit inside it.
SURFACE_KEY = "heart_surface"
# Triangles per part. A moving part is meshed once and carried through the beat as morph
# targets, so it can be as detailed as a still one.
MOVING_TRIANGLES = 24_000
SURFACE_TRIANGLES = 60_000
STATIC_TRIANGLES = 40_000
# (blur in voxels, windowed-sinc iterations) before meshing: at this much detail a lighter touch
# leaves the label grid's 1.5 mm steps as ripples in the highlights. The heart surface gets the
# most; moving parts a little less, as they include thin walls.
SURFACE_SMOOTHING = (1.5, 60)
MOVING_SMOOTHING = (1.3, 50)
STATIC_SMOOTHING = (1.2, 40)
CT_SPACING_MM = 1.25  # finest grid; wide scans get a coarser one to stay under MAX_CT_VOXELS
MAX_CT_VOXELS = 7_000_000  # keeps the shared page's CT download near 5 MB
CROP_MARGIN_MM = 15  # kept around the labelled anatomy
# The CT is stored as one byte per voxel: value = (HU - HU_MIN) / HU_STEP, clipped to 0..255.
HU_MIN, HU_STEP = -1000.0, 10.0
FILES = ("presentation.json", "anatomy.b64.txt", "ct.b64.txt", "labels.b64.txt", "motion.b64.txt")  # motion: 4D scans only
MOTION_SPACING_MM = 4.0  # the tracked motion, for moving the CT through the beat; it varies smoothly
# The Heart Explorer page is written for hosts that wrap it in a minimal document, as the
# claude.ai artifact host does; everywhere else it gets this same wrapper.
PAGE_SKELETON = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
    # The heart of the page's title bar, as the browser tab's icon.
    "<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E"
    "%3Cpath fill='%23ea4b4f' d='M12 21s-7.5-4.6-9.6-9.4C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.1 4.4 2.6.8-1.5 2.3-2.6 "
    "4.4-2.6 3.6 0 5.7 3.7 4.2 7.1C19.5 16.4 12 21 12 21z'/%3E%3C/svg%3E\">"
    "<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}"
    "body{margin:0}[hidden]{display:none!important}</style></head><body>"
)


def page_document(fragment: str) -> str:
    """The Heart Explorer page as a complete HTML document."""
    return PAGE_SKELETON + fragment + "</body></html>"


def bundle(page: str, presentations: list[Path], out_dir: Path) -> list[dict]:
    """A static site with the Heart Explorer and these presentations, the first opening by default.
    The folder can be served from any web host; it needs nothing else."""
    if out_dir.exists() and any(out_dir.iterdir()):
        raise FileExistsError(f"{out_dir} is not empty; bundle into a new folder")
    patients = []
    for index, folder in enumerate(presentations):
        manifest = json.loads((folder / "presentation.json").read_text())
        dataset_id = folder.parent.name
        base = "data/" if index == 0 else f"data/patients/{dataset_id}/"
        (out_dir / base).mkdir(parents=True, exist_ok=True)
        for name in FILES:
            if (folder / name).exists():
                shutil.copy2(folder / name, out_dir / base / name)
        patients.append({
            "id": dataset_id,
            "title": manifest["title"],
            "description": manifest.get("description", ""),
            "phases": manifest["phases"],
            "base": base,
        })
    (out_dir / "data" / "patients.json").write_text(json.dumps({"patients": patients}, indent=2))
    (out_dir / "index.html").write_text(page_document(page))
    return patients


def _packed(data: bytes, level: int) -> bytes:
    """Gzip, then base64: web hosts that only serve text and image types can still carry it."""
    return base64.b64encode(gzip.compress(data, compresslevel=level))


def _load_label_maps(labels_dir: Path, phases: int) -> list[tuple[np.ndarray, np.ndarray]]:
    maps = []
    for phase in range(phases):
        image = nib.load(labels_dir / f"phase_{phase:02d}.nii.gz")
        maps.append((np.asarray(image.dataobj, dtype=np.uint8), image.affine))
    return maps


def _anatomy(label_maps, center: np.ndarray, reference: int, progress) -> tuple[list[Part], dict[str, list[float]], Motion | None]:
    """Smoothed meshes of every structure plus the heart surface. In a 4D scan the moving parts
    are meshed at the reference moment and followed through the beat on the GPU (backend.motion),
    so each keeps the same vertices at every moment: morph targets the page blends smoothly."""
    phases = len(label_maps)
    labels_at = [labels for labels, _ in label_maps]
    affine = label_maps[0][1]
    heart_labels = tuple(label for s in STRUCTURES if s.group == "Heart" for label in s.labels)
    moving = phases > 1
    motion = None
    if moving:
        groups = [s.labels for s in STRUCTURES if s.dynamic] + [heart_labels]
        motion = Motion(labels_at, reference, groups, lambda f, m: progress(0.6 * f, m))
    to_voxels = np.linalg.inv(affine[:3, :3]).T

    def part(key: str, labels: tuple[int, ...], follow: bool, budget: int, smoothing: tuple[float, int], iso: float = 0.6, grow: int = 0) -> Part | None:
        # A part missing at the reference moment comes from the first moment that has it, and stays still.
        present = [phase for phase in ([reference] if follow else []) + list(range(phases)) if np.isin(labels_at[phase], labels).any()]
        if not present:
            return None
        phase = present[0]
        mask = _clean_mask(np.isin(labels_at[phase], labels))
        if grow:
            mask = sitk.GetArrayFromImage(sitk.BinaryDilate(sitk.GetImageFromArray(mask.astype(np.uint8)), [grow] * 3)).astype(bool)
        blur, iterations = smoothing
        mesh = _mesh(mask, affine, center, budget, iso=iso, smoothing=iterations, blur=blur)
        if mesh is None:
            return None
        moments = None
        if motion and follow and phase == reference:
            ijk = (mesh.points.astype(np.float64) + center - affine[:3, 3]) @ to_voxels
            paths = motion.follow(ijk, mesh.faces, labels, iso, grow, blur=blur)
            points = (paths.astype(np.float64) @ affine[:3, :3].T + affine[:3, 3] - center).astype(np.float32)
            normals = vertex_normals(torch.from_numpy(points), torch.from_numpy(mesh.faces.astype(np.int64))).numpy()
            if (normals[reference] * mesh.normals).sum(axis=1).mean() < 0:  # match the mesh's outward normals
                normals = -normals
            moments = (points, normals)
        # Openness, scaled so the part's typical open surface is 1 and its grooves fall below.
        raw = bake(mask, affine, center, mesh.points, mesh.normals)
        openness = np.clip(raw / max(np.percentile(raw, 75), 1e-3), 0, 1)
        return Part(key, mesh.points, mesh.normals, mesh.faces, moments, openness)

    parts = []
    for index, structure in enumerate(STRUCTURES):
        follow = moving and structure.dynamic
        made = part(
            structure.key,
            structure.labels,
            follow,
            MOVING_TRIANGLES if follow else STATIC_TRIANGLES,
            MOVING_SMOOTHING if follow else STATIC_SMOOTHING,
        )
        if made:
            parts.append(made)
        progress(0.6 + 0.35 * (index + 1) / (len(STRUCTURES) + 1), f"Shaping the {structure.name.lower()}")
    # The chamber labels are blood pools; one voxel of growth stands in for their walls.
    surface = part(SURFACE_KEY, heart_labels, moving, SURFACE_TRIANGLES, SURFACE_SMOOTHING, iso=0.5, grow=1)
    if surface:
        parts.append(surface)
    surface_volumes = [
        float(_clean_mask(np.isin(labels, heart_labels)).sum() * abs(np.linalg.det(affine[:3, :3])) / 1000) for labels in labels_at
    ]
    progress(1.0, "Shaping the heart surface")
    return parts, {SURFACE_KEY: surface_volumes}, motion


def _motion_file(motion: Motion, affine: np.ndarray, center: np.ndarray, destination: Path) -> dict:
    """The tracked motion for moving the CT through the beat: per moment, how far each point of
    the moving region is from where it was at the reference moment, one signed byte per axis."""
    frames, grid = motion.sources(affine, center, MOTION_SPACING_MM)
    step = max(float(np.abs(frames).max()) / 127, 0.01)
    quantized = np.clip(np.round(frames / step), -127, 127).astype(np.int8)
    destination.write_bytes(_packed(quantized.tobytes(), 9))
    return {"file": destination.name, **grid, "step_mm": round(step, 5), "phases": len(frames)}


def _pack(data: bytes, destination: Path) -> None:
    """Write the glTF, quantized and compressed with gltfpack when it is installed, then packed."""
    gltfpack = shutil.which("gltfpack")
    if gltfpack:
        with tempfile.TemporaryDirectory() as work:
            raw, packed = Path(work) / "raw.glb", Path(work) / "packed.glb"
            raw.write_bytes(data)
            # -kn keeps every named part; -cc adds meshopt compression, which the page decodes.
            subprocess.run([gltfpack, "-i", str(raw), "-o", str(packed), "-kn", "-cc"], check=True, capture_output=True)
            data = packed.read_bytes()
    destination.write_bytes(_packed(data, 9))


def _labelled_bounds(labels: sitk.Image) -> np.ndarray | None:
    """RAS box (2, 3) around every voxel the AI labelled as one of the structures shown."""
    labelled = np.isin(sitk.GetArrayViewFromImage(labels), [label for s in STRUCTURES for label in s.labels])
    if not labelled.any():
        return None
    k, j, i = np.nonzero(labelled)
    edges = [(lo - 0.5, hi + 0.5) for lo, hi in ((i.min(), i.max()), (j.min(), j.max()), (k.min(), k.max()))]
    corners = np.array([labels.TransformContinuousIndexToPhysicalPoint(c) for c in product(*edges)])
    corners[:, :2] *= -1  # ITK is LPS
    return np.stack([corners.min(axis=0), corners.max(axis=0)])


def _volumes(source: Path, labels_path: Path, phase: int, center: np.ndarray) -> tuple[bytes, bytes, dict]:
    """The CT and its labels for one phase, resampled onto a common RAS grid in scene millimetres.
    The grid covers the labelled anatomy with a margin, as finely as the voxel budget allows."""
    volume = open_volume(source)
    frame = volume.frames[min(phase, len(volume.frames) - 1)]
    model_labels = sitk.ReadImage(str(labels_path))
    low, high = volume.bounds
    anatomy = _labelled_bounds(model_labels)
    if anatomy is not None:
        low = np.maximum(low, anatomy[0] - CROP_MARGIN_MM)
        high = np.minimum(high, anatomy[1] + CROP_MARGIN_MM)
    spacing = max(CT_SPACING_MM, float(np.cbrt(np.prod(high - low) / MAX_CT_VOXELS)))
    size = np.maximum(1, np.round((high - low) / spacing)).astype(int)
    first = low + spacing / 2  # centre of the first voxel, RAS
    reference = sitk.Image([int(n) for n in size], sitk.sitkUInt8)
    reference.SetSpacing([spacing] * 3)
    # Index axes run along +R, +A, +S: LPS directions -x, -y, +z.
    reference.SetDirection((-1, 0, 0, 0, -1, 0, 0, 0, 1))
    reference.SetOrigin((-first[0], -first[1], first[2]))

    # Smoothing to the new grid's scale first avoids aliasing noise, which also gzips better.
    smoothed = sitk.SmoothingRecursiveGaussian(frame, spacing / 2)
    ct = sitk.Resample(smoothed, reference, sitk.Transform(), sitk.sitkLinear, -1024.0, sitk.sitkFloat32)
    hu = sitk.GetArrayFromImage(ct)  # (z, y, x): x varies fastest, as WebGL 3D textures expect
    ct_bytes = np.clip(np.round((hu - HU_MIN) / HU_STEP), 0, 255).astype(np.uint8).tobytes()

    # The model's labels sit on a coarser 1.5 mm grid. Resampling each structure's mask smoothly and
    # keeping, per voxel, the structure that covers it most gives smooth boundaries, not blocks.
    model_array = sitk.GetArrayFromImage(model_labels)
    regions = np.zeros(sitk.GetArrayViewFromImage(reference).shape, np.uint8)
    strongest = np.full(regions.shape, 0.5, np.float32)
    for index, structure in enumerate(STRUCTURES, start=1):
        mask = sitk.GetImageFromArray(np.isin(model_array, structure.labels).astype(np.float32))
        mask.CopyInformation(model_labels)
        cover = sitk.GetArrayFromImage(sitk.Resample(mask, reference, sitk.Transform(), sitk.sitkLinear, 0.0, sitk.sitkFloat32))
        wins = cover > strongest
        regions[wins] = index
        strongest[wins] = cover[wins]
    label_bytes = regions.tobytes()

    meta = {
        "size": [int(n) for n in size],
        "spacing_mm": round(spacing, 4),
        "origin_mm": [round(float(v), 3) for v in first - center],  # first voxel centre, scene space
        "hu_min": HU_MIN,
        "hu_step": HU_STEP,
        "phase": int(phase),
        "label_keys": [structure.key for structure in STRUCTURES],  # label value 1 is the first key
    }
    return _packed(ct_bytes, 6), _packed(label_bytes, 9), meta


def export_presentation(dataset: dict, scene: dict, labels_dir: Path, source: Path, out_dir: Path, progress=None) -> dict:
    """Write the Heart Explorer data (presentation.json, anatomy, CT and labels) into out_dir."""
    progress = progress or (lambda fraction, message: None)
    phases = scene["phases"]
    center = np.array(scene["center_ras_mm"])
    out_dir.mkdir(parents=True, exist_ok=True)

    progress(0.0, "Reading the AI labels")
    label_maps = _load_label_maps(labels_dir, phases)
    # The fullest moment is the reference: the shape the 3D model rests in, and the CT shown.
    ed_phase = scene.get("function", {}).get("left_ventricle", {}).get("ed_phase", 0)
    parts, extra_volumes, motion = _anatomy(label_maps, center, ed_phase, lambda f, m: progress(0.05 + 0.75 * f, m))
    progress(0.82, "Compressing the 3D model")
    for stale in [*out_dir.glob("*.gz"), out_dir / "motion.b64.txt"]:
        stale.unlink(missing_ok=True)
    _pack(write_glb(parts), out_dir / "anatomy.b64.txt")
    motion_meta = _motion_file(motion, label_maps[0][1], center, out_dir / "motion.b64.txt") if motion else None
    if torch.cuda.is_available():
        torch.cuda.empty_cache()  # hand the motion tracking's GPU memory back

    progress(0.9, "Preparing the CT scan")
    ct, labels, ct_meta = _volumes(source, labels_dir / f"phase_{ed_phase:02d}.nii.gz", ed_phase, center)
    (out_dir / "ct.b64.txt").write_bytes(ct)
    (out_dir / "labels.b64.txt").write_bytes(labels)

    structures = [
        {key: entry[key] for key in ("key", "name", "group", "color", "opacity", "volume_ml", "volumes_ml") if key in entry}
        for entry in scene["structures"]
    ]
    surface = extra_volumes[SURFACE_KEY]
    structures.append({
        "key": SURFACE_KEY,
        "name": "Whole heart",
        "group": "Heart",
        "color": [0.55, 0.16, 0.13],
        "opacity": 1.0,
        "volume_ml": round(surface[0], 1),
        **({"volumes_ml": [round(v, 1) for v in surface]} if phases > 1 else {}),
    })
    manifest = {
        "title": dataset["name"],
        "description": dataset.get("description", ""),
        "source": dataset.get("source", ""),
        "model": scene.get("model", ""),
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "phases": phases,
        "structures": structures,
        "function": scene.get("function", {}),
        # Gzipped glTF, CT and labels, each base64-encoded.
        "anatomy": "anatomy.b64.txt",
        "ct": {"file": "ct.b64.txt", "labels": "labels.b64.txt", **ct_meta},
        **({"motion": motion_meta} if motion_meta else {}),
        # The AI's check-up of the heart from these measurements, for the page's Operate mode.
        "checkup": check_heart(scene, *label_maps[ed_phase]),
    }
    (out_dir / "presentation.json").write_text(json.dumps(manifest, indent=2))
    progress(0.97, "Writing the Omniverse RTX scene")
    volumes = {entry["key"]: entry["volume_ml"] for entry in structures}
    showcase = write_showcase(parts, phases, volumes, out_dir / "showcase.usd")
    (out_dir / "showcase.json").write_text(json.dumps(showcase, indent=2))
    progress(1.0, "Presentation ready")
    return manifest
