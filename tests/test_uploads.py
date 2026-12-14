"""Checks and de-identification of uploaded images (backend/uploads.py), on small synthetic files."""

import dataclasses
import io

import nibabel as nib
import numpy as np
import pydicom
import pytest
import SimpleITK as sitk
from fastapi.testclient import TestClient
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import CTImageStorage, ExplicitVRLittleEndian, generate_uid

from backend import main, uploads
from backend.uploads import UploadRejected, check_content, decoded_bytes, deidentify, scan

SALT = b"test salt"
VOXELS = np.arange(24, dtype=np.int16).reshape(4, 3, 2)  # (z, y, x)


def nifti(path, descrip=b"Doe Jane 1970-01-01"):
    image = nib.Nifti1Image(VOXELS.transpose(2, 1, 0), np.eye(4))
    image.header["descrip"] = descrip
    image.header.extensions.append(nib.nifti1.Nifti1Extension(6, b"Patient: Jane Doe"))
    nib.save(image, path)
    return path


def nrrd(path, extra=""):
    header = (
        "NRRD0004\n# Complete NRRD file format specification at:\n# http://teem.sourceforge.net/nrrd/format.html\n"
        "# scanned for Jane Doe\ntype: short\ndimension: 3\nspace: left-posterior-superior\nsizes: 2 3 4\n"
        "space directions: (1,0,0) (0,1,0) (0,0,1)\nkinds: domain domain domain\nendian: little\nencoding: raw\n"
        f"space origin: (0,0,0)\ncontent: Jane Doe chest CT\nPatientName:=Jane Doe\n{extra}\n"
    )
    path.write_bytes(header.encode() + VOXELS.tobytes())
    return path


def metaimage(path, data_file="LOCAL"):
    sitk.WriteImage(sitk.GetImageFromArray(VOXELS), str(path))
    data = path.read_bytes()
    marker = b"ElementDataFile = LOCAL\n"
    head, body = data.split(marker, 1)
    path.write_bytes(head + b"PatientName = Jane Doe\n" + f"ElementDataFile = {data_file}\n".encode() + body)
    return path


def dicom(path, series_uid, burned_in=False):
    meta = FileMetaDataset()
    meta.MediaStorageSOPClassUID = CTImageStorage
    meta.MediaStorageSOPInstanceUID = sop = generate_uid()
    meta.TransferSyntaxUID = ExplicitVRLittleEndian
    ds = Dataset()
    ds.file_meta = meta
    ds.SOPClassUID, ds.SOPInstanceUID = CTImageStorage, sop
    ds.StudyInstanceUID, ds.SeriesInstanceUID = "1.2.3.4", series_uid
    ds.PatientName, ds.PatientID, ds.PatientBirthDate = "Doe^Jane", "MRN12345", "19700101"
    ds.InstitutionName, ds.StudyDate, ds.Modality = "General Hospital", "20260101", "CT"
    source = Dataset()
    source.PatientName = "Doe^Jane"  # identifiers can hide in nested sequences
    ds.SourceImageSequence = [source]
    ds.private_block(0x0011, "ACME", create=True).add_new(0x01, "LO", "ward 7")
    if burned_in:
        ds.BurnedInAnnotation = "YES"
    ds.Rows, ds.Columns, ds.BitsAllocated, ds.BitsStored, ds.HighBit = 4, 4, 16, 16, 15
    ds.PixelRepresentation, ds.SamplesPerPixel, ds.PhotometricInterpretation = 1, 1, "MONOCHROME2"
    ds.PixelData = np.arange(16, dtype=np.int16).tobytes()
    ds.save_as(path, enforce_file_format=True)
    return path


def test_dicom_loses_its_identifiers_but_keeps_its_pixels_and_series(tmp_path):
    first, second = dicom(tmp_path / "a.dcm", "1.2.3.4.5"), dicom(tmp_path / "b.dcm", "1.2.3.4.5")
    check_content(first, "DICOM")
    removed = deidentify(first, "DICOM", SALT)
    deidentify(second, "DICOM", SALT)
    assert {"PatientName", "PatientID", "PatientBirthDate", "InstitutionName", "StudyDate", "private tags", "UIDs"} <= set(removed)
    ds, other = pydicom.dcmread(first), pydicom.dcmread(second)
    assert "PatientName" not in ds and "PatientName" not in ds.SourceImageSequence[0]
    assert not any(element.tag.is_private for element in ds.iterall())
    assert ds.SeriesInstanceUID.startswith("2.25.") and ds.SeriesInstanceUID == other.SeriesInstanceUID
    assert ds.SOPInstanceUID == ds.file_meta.MediaStorageSOPInstanceUID != other.SOPInstanceUID
    assert ds.PatientIdentityRemoved == "YES" and ds.Modality == "CT"
    assert np.array_equal(ds.pixel_array.ravel(), np.arange(16))


def test_dicom_with_text_burned_into_the_pixels_is_refused(tmp_path):
    with pytest.raises(UploadRejected, match="burned"):
        deidentify(dicom(tmp_path / "a.dcm", "1.2.3", burned_in=True), "DICOM", SALT)


def test_nifti_loses_its_free_text_and_extensions(tmp_path):
    path = nifti(tmp_path / "scan.nii.gz")
    check_content(path, "NIfTI")
    assert set(deidentify(path, "NIfTI", SALT)) == {"descrip", "extensions"}
    image = nib.load(path)
    assert image.header["descrip"].item() == b"" and not image.header.extensions
    assert b"Jane" not in path.read_bytes() and b"Jane" not in __import__("gzip").decompress(path.read_bytes())
    assert np.array_equal(np.asarray(image.dataobj).transpose(2, 1, 0), VOXELS)
    assert deidentify(path, "NIfTI", SALT) == []  # nothing left to remove: the file is not rewritten


def test_nrrd_keeps_only_its_geometry(tmp_path):
    path = nrrd(tmp_path / "scan.nrrd")
    check_content(path, "NRRD")
    assert set(deidentify(path, "NRRD", SALT)) == {"comments", "content", "PatientName"}
    assert b"Jane" not in path.read_bytes()
    image = sitk.ReadImage(str(path))
    assert np.array_equal(sitk.GetArrayFromImage(image), VOXELS) and image.GetSize() == (2, 3, 4)


def test_metaimage_keeps_only_its_geometry(tmp_path):
    path = metaimage(tmp_path / "scan.mha")
    check_content(path, "MetaImage")
    assert deidentify(path, "MetaImage", SALT) == ["PatientName"]
    assert np.array_equal(sitk.GetArrayFromImage(sitk.ReadImage(str(path))), VOXELS)


@pytest.mark.parametrize("make, name, image_format", [
    (lambda path: metaimage(path, "/etc/passwd"), "scan.mha", "MetaImage"),
    (lambda path: nrrd(path, "data file: /etc/shadow\n"), "scan.nrrd", "NRRD"),
])
def test_images_that_point_at_other_files_are_refused(tmp_path, make, name, image_format):
    with pytest.raises(UploadRejected, match="another file"):
        check_content(make(tmp_path / name), image_format)


@pytest.mark.parametrize("name, image_format", [("scan.dcm", "DICOM"), ("scan.nii.gz", "NIfTI"), ("scan.nrrd", "NRRD")])
def test_files_that_are_not_what_their_name_says_are_refused(tmp_path, name, image_format):
    path = tmp_path / name
    path.write_bytes(b"MZ\x90\x00" + bytes(2000))  # a Windows program, say
    with pytest.raises(UploadRejected):
        check_content(path, image_format)


def test_the_decoded_size_comes_from_the_header():
    assert decoded_bytes({"format": "NRRD", "size": [512, 512, 300], "pixel_type": "16-bit signed integer", "components_per_pixel": 10}) == 512 * 512 * 300 * 2 * 10
    assert decoded_bytes({"format": "DICOM", "tags": {"Rows": 512, "Columns": 512, "BitsAllocated": 16}}) == 512 * 512 * 2


def test_the_malware_scanner_decides(tmp_path):
    path = tmp_path / "scan.nrrd"
    path.write_bytes(b"NRRD0004\n")
    scan(path, "", 5)  # none configured
    scan(path, "test -f {path}", 5)
    with pytest.raises(UploadRejected, match="threat"):
        scan(path, "false", 5)
    with pytest.raises(UploadRejected, match="could not check"):
        scan(path, "/no/such/scanner {path}", 5)


@pytest.fixture
def api(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "CATALOG_PATH", tmp_path / "catalog.json")
    monkeypatch.setattr(main, "RAW_DIR", tmp_path / "raw")
    monkeypatch.setattr(main, "PROCESSED_DIR", tmp_path / "processed")
    (tmp_path / "raw").mkdir()
    monkeypatch.setattr(main, "settings", dataclasses.replace(main.settings, min_free_disk_bytes=0))
    monkeypatch.setattr(main.audit, "record", lambda **fields: None)
    client = TestClient(main.app, client=("127.0.0.1", 50000))
    dataset = client.post("/api/datasets", json={"name": "Synthetic"}).json()
    return client, dataset["id"], tmp_path / "raw" / dataset["id"]


def upload(client, dataset_id, path):
    return client.post(f"/api/datasets/{dataset_id}/files", files={"files": (path.name, io.BytesIO(path.read_bytes()))})


def test_an_upload_is_kept_only_de_identified(api, tmp_path):
    client, dataset_id, folder = api
    reply = upload(client, dataset_id, nifti(tmp_path / "chest.nii.gz"))
    assert reply.status_code == 201
    assert nib.load(folder / "chest.nii.gz").header["descrip"].item() == b""
    assert client.get(f"/api/datasets/{dataset_id}").json()["files"][0]["name"] == "chest.nii.gz"


def test_a_refused_upload_leaves_nothing_behind(api, tmp_path, monkeypatch):
    client, dataset_id, folder = api
    reply = upload(client, dataset_id, metaimage(tmp_path / "chest.mha", "../../catalog.json"))
    assert reply.status_code == 422 and "another file" in reply.json()["detail"]
    monkeypatch.setattr(main, "settings", dataclasses.replace(main.settings, scan_command="false", min_free_disk_bytes=0))
    assert upload(client, dataset_id, nifti(tmp_path / "chest.nii.gz")).status_code == 422
    assert list(folder.iterdir()) == []
    assert client.get(f"/api/datasets/{dataset_id}").json()["files"] == []


def test_a_dataset_cannot_grow_past_its_size_limit(api, tmp_path, monkeypatch):
    client, dataset_id, folder = api
    monkeypatch.setattr(main, "settings", dataclasses.replace(main.settings, max_dataset_bytes=100, min_free_disk_bytes=0))
    assert upload(client, dataset_id, nifti(tmp_path / "chest.nii.gz")).status_code == 413
    assert list(folder.iterdir()) == []


def test_a_deleted_dataset_leaves_nothing_behind(api, tmp_path):
    client, dataset_id, folder = api
    upload(client, dataset_id, nifti(tmp_path / "chest.nii.gz"))
    (tmp_path / "processed" / dataset_id / "labels").mkdir(parents=True)
    assert client.delete(f"/api/datasets/{dataset_id}").json() == {"deleted": dataset_id}
    assert not folder.exists() and not (tmp_path / "processed" / dataset_id).exists()
    assert client.get(f"/api/datasets/{dataset_id}").status_code == 404
    assert client.delete(f"/api/datasets/{dataset_id}").status_code == 404


def test_uploads_module_has_no_unknown_dicom_keywords():
    assert all(pydicom.datadict.tag_for_keyword(keyword) for keyword in uploads.DICOM_REMOVED + uploads.DICOM_UIDS)


def test_the_ai_segments_a_dicom_folders_largest_series(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "RAW_DIR", tmp_path)
    folder = tmp_path / "set1"
    folder.mkdir()
    dicom(folder / "scout.dcm", "1.2.3.4.9")  # a scout image beside the scan, a series of its own
    for index in range(3):
        dicom(folder / f"slice{index}.dcm", "1.2.3.4.5")
    dataset = {"id": "set1", "files": [{"name": name} for name in ("scout.dcm", "slice0.dcm", "slice1.dcm", "slice2.dcm")]}
    assert main._main_series_file(dataset).startswith("slice")
    assert main._main_series_file({"id": "set1", "files": [{"name": "scan.nrrd"}]}) is None
