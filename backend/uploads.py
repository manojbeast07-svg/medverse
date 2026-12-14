"""What an uploaded image must pass before it is kept: its content must be the format its name
claims, self-contained (no header pointing at other files on the server), of a size the server
can open, and clean by the malware scanner if one is configured; then identifying header fields
are removed (DICOM: a subset of the PS3.15 Basic Application Level Confidentiality Profile).

Pixel data is not inspected: text burned into the image cannot be removed here, so DICOM marked
as having burned-in annotation is refused.
"""

from pathlib import Path
import gzip
import hashlib
import re
import shlex
import shutil
import struct
import subprocess

import pydicom
from pydicom.uid import UID

CHUNK = 1024 * 1024
HEADER_LIMIT = 256 * 1024  # longest text header read (NRRD, MetaImage)
NIFTI_PREFIX_LIMIT = 64 * 1024**2  # header and extensions, before the voxels
NRRD_BOILERPLATE = ("# Complete NRRD file format specification at:", "# http://teem.sourceforge.net/nrrd/format.html")

# NRRD fields kept: geometry and encoding. Free text (content, comments, labels, units) and
# key/value pairs other than Slicer's sequence index go.
NRRD_FIELDS = {
    "type", "dimension", "space", "space dimension", "sizes", "space directions", "kinds", "endian",
    "encoding", "space origin", "measurement frame", "space units", "spacings", "thicknesses",
    "axis mins", "axis maxs", "centers", "centerings", "line skip", "byte skip", "block size",
    "old min", "old max", "min", "max",
}
NRRD_KEYS = re.compile(r"(DataNodeClassName|axis \d+ index (type|values))")
METAIMAGE_FIELDS = {
    "ObjectType", "NDims", "BinaryData", "BinaryDataByteOrderMSB", "ElementByteOrderMSB", "CompressedData",
    "CompressedDataSize", "TransformMatrix", "Offset", "Position", "Origin", "CenterOfRotation", "Rotation",
    "Orientation", "AnatomicalOrientation", "ElementSpacing", "ElementSize", "DimSize", "HeaderSize",
    "ElementNumberOfChannels", "ElementType", "ElementMin", "ElementMax", "ElementDataFile",
}
# DICOM attributes removed: who the patient is, who saw them where and when, free-text notes.
DICOM_REMOVED = (
    "PatientName", "PatientID", "IssuerOfPatientID", "PatientBirthDate", "PatientBirthTime", "PatientSex",
    "PatientAge", "PatientSize", "PatientWeight", "PatientAddress", "PatientTelephoneNumbers",
    "PatientMotherBirthName", "OtherPatientIDs", "OtherPatientNames", "OtherPatientIDsSequence",
    "PatientBirthName", "MilitaryRank", "BranchOfService", "EthnicGroup", "Occupation", "PatientComments",
    "PatientReligiousPreference", "MedicalRecordLocator", "AdditionalPatientHistory", "AdmittingDiagnosesDescription",
    "PregnancyStatus", "InstitutionName", "InstitutionAddress", "InstitutionalDepartmentName",
    "ReferringPhysicianName", "ReferringPhysicianAddress", "ReferringPhysicianTelephoneNumbers",
    "PerformingPhysicianName", "NameOfPhysiciansReadingStudy", "OperatorsName", "PhysiciansOfRecord",
    "RequestingPhysician", "ScheduledPerformingPhysicianName", "StudyID", "AccessionNumber", "StudyDate",
    "SeriesDate", "AcquisitionDate", "ContentDate", "StudyTime", "SeriesTime", "AcquisitionTime",
    "ContentTime", "AcquisitionDateTime", "InstanceCreationDate", "InstanceCreationTime", "StationName",
    "DeviceSerialNumber", "StudyDescription", "SeriesDescription", "RequestAttributesSequence",
    "RequestedProcedureDescription", "PerformedProcedureStepDescription", "PerformedProcedureStepID",
    "PerformedProcedureStepStartDate", "PerformedProcedureStepStartTime", "ScheduledProcedureStepID",
    "ImageComments", "FrameComments", "TextComments", "ReferencedPatientSequence", "ReferencedStudySequence",
    "PersonName", "ContentCreatorName", "CountryOfResidence", "RegionOfResidence", "CurrentPatientLocation",
    "PatientState", "PatientInsurancePlanCodeSequence", "ResponsibleOrganization", "ResponsiblePerson",
)
DICOM_UIDS = ("StudyInstanceUID", "SeriesInstanceUID", "SOPInstanceUID", "FrameOfReferenceUID",
              "ReferencedSOPInstanceUID", "IrradiationEventUID", "SynchronizationFrameOfReferenceUID")


class UploadRejected(Exception):
    """The upload cannot be kept; the message says why, for the uploader."""


def check_content(path: Path, image_format: str) -> None:
    """The file's bytes are the format its name claims, and it holds its own pixel data."""
    with path.open("rb") as file:
        head = file.read(1024)
    if image_format == "DICOM":
        if head[128:132] != b"DICM":
            raise UploadRejected(f"{path.name} is not a DICOM Part 10 file")
    elif image_format == "NIfTI":
        if head[:2] == b"\x1f\x8b":
            with gzip.open(path, "rb") as file:
                head = file.read(4)
        if not (_int32(head, "<") in (348, 540) or _int32(head, ">") in (348, 540)):
            raise UploadRejected(f"{path.name} is not a NIfTI image")
    elif image_format == "NRRD":
        if not head.startswith(b"NRRD000"):
            raise UploadRejected(f"{path.name} is not a NRRD image")
        header, _ = _text_header(path, b"\n\n")
        for line in header.splitlines()[1:]:
            name = line.split(":", 1)[0].strip().lower()
            if name in ("data file", "datafile"):
                raise UploadRejected(f"{path.name} refers to pixel data in another file; upload a single-file (attached) NRRD")
    elif image_format == "MetaImage":
        header, _ = _metaimage_header(path)
        fields = dict(header)
        if fields.get("ObjectType", "").lower() != "image":
            raise UploadRejected(f"{path.name} is not a MetaImage image")
        if fields.get("ElementDataFile", "").upper() != "LOCAL":
            raise UploadRejected(f"{path.name} refers to pixel data in another file; upload a single-file .mha")


def decoded_bytes(metadata: dict) -> int:
    """How much memory the image takes once opened, from its header."""
    if metadata["format"] == "DICOM":
        tags = metadata["tags"]
        voxels = int(tags.get("Rows", 0)) * int(tags.get("Columns", 0)) * int(tags.get("NumberOfFrames", 1) or 1)
        return voxels * max(1, int(tags.get("BitsAllocated", 16)) // 8)
    voxels = 1
    for side in metadata["size"]:
        voxels *= int(side)
    bits = re.search(r"(\d+)-bit", metadata["pixel_type"])
    per_component = int(bits.group(1)) // 8 if bits else 8
    return voxels * per_component * int(metadata.get("components_per_pixel", 1))


def scan(path: Path, command: str, timeout_s: float) -> None:
    """Run the configured malware scanner; anything but a clean result refuses the file."""
    if not command:
        return
    arguments = [part.replace("{path}", str(path)) for part in shlex.split(command)]
    try:
        result = subprocess.run(arguments, capture_output=True, text=True, timeout=timeout_s)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise UploadRejected(f"The malware scanner could not check {path.name}: {exc}") from exc
    if result.returncode != 0:
        verdict = "found a threat in" if result.returncode == 1 else "could not check"
        raise UploadRejected(f"The malware scanner {verdict} {path.name}")


def deidentify(path: Path, image_format: str, salt: bytes) -> list[str]:
    """Remove identifying header fields in place; the names of those removed, for the audit log."""
    if image_format == "DICOM":
        return _deidentify_dicom(path, salt)
    if image_format == "NIfTI":
        return _deidentify_nifti(path)
    if image_format == "NRRD":
        return _deidentify_nrrd(path)
    if image_format == "MetaImage":
        return _deidentify_metaimage(path)
    return []


def _deidentify_dicom(path: Path, salt: bytes) -> list[str]:
    dataset = pydicom.dcmread(path)
    if str(dataset.get("BurnedInAnnotation", "")).upper() == "YES":
        raise UploadRejected(f"{path.name} has text burned into its pixels, which cannot be de-identified here")
    removed = []
    for item in list(_datasets(dataset)):  # nested sequences too
        for keyword in DICOM_REMOVED:
            if keyword in item:
                delattr(item, keyword)
                if keyword not in removed:
                    removed.append(keyword)
    if any(element.tag.is_private for element in dataset.iterall()):
        dataset.remove_private_tags()
        removed.append("private tags")
    overlays = [element.tag for element in dataset if 0x6000 <= element.tag.group <= 0x60FF and element.tag.group % 2 == 0]
    for tag in overlays:
        del dataset[tag]
    if overlays:
        removed.append("overlays")

    # UIDs are replaced the same way in every file, so a series still holds together.
    def replace(uid: str) -> UID:
        return UID("2.25." + str(int(hashlib.sha256(salt + uid.encode()).hexdigest()[:30], 16)))

    for element in dataset.iterall():
        if element.keyword in DICOM_UIDS and element.value:
            element.value = replace(str(element.value))
            if "UIDs" not in removed:
                removed.append("UIDs")
    if "MediaStorageSOPInstanceUID" in dataset.file_meta and "SOPInstanceUID" in dataset:
        dataset.file_meta.MediaStorageSOPInstanceUID = dataset.SOPInstanceUID
    dataset.PatientIdentityRemoved = "YES"
    dataset.DeidentificationMethod = "MedVerse XR: PS3.15 Basic Profile subset"  # at most 64 characters (LO)
    temporary = path.with_name(path.name + ".deid")
    dataset.save_as(temporary, enforce_file_format=True)
    temporary.replace(path)
    return removed


def _datasets(dataset):
    """A DICOM dataset and every dataset in its sequences."""
    yield dataset
    for element in dataset:
        if element.VR == "SQ":
            for item in element.value:
                yield from _datasets(item)


# NIfTI free-text fields, as (offset, length), and where the header ends, for NIfTI-1 and -2.
_NIFTI_TEXT = {
    348: {"data_type": (4, 10), "db_name": (14, 18), "descrip": (148, 80), "aux_file": (228, 24), "intent_name": (328, 16)},
    540: {"descrip": (240, 80), "aux_file": (320, 24), "intent_name": (508, 16)},
}


def _deidentify_nifti(path: Path) -> list[str]:
    compressed = path.open("rb").read(2) == b"\x1f\x8b"
    opener = gzip.open if compressed else open
    with opener(path, "rb") as file:
        head = bytearray(file.read(544))
    endian = "<" if _int32(head, "<") in (348, 540) else ">"
    size = _int32(head, endian)
    if size == 348:
        vox_offset = int(struct.unpack_from(endian + "f", head, 108)[0])
    else:
        vox_offset = struct.unpack_from(endian + "q", head, 168)[0]
    if vox_offset > NIFTI_PREFIX_LIMIT:
        raise UploadRejected(f"{path.name} has a header {vox_offset} bytes long, more than an image needs")
    with opener(path, "rb") as file:
        prefix = bytearray(file.read(max(vox_offset, size + 4)))
    removed = []
    for name, (offset, length) in _NIFTI_TEXT[size].items():
        if any(prefix[offset:offset + length]):
            prefix[offset:offset + length] = bytes(length)
            removed.append(name)
    if len(prefix) > size and prefix[size] != 0:  # extensions, such as a copy of the DICOM header
        prefix[size:size + 4] = bytes(4)
        prefix[size + 4:] = bytes(len(prefix) - size - 4)
        removed.append("extensions")
    if not removed:
        return []
    temporary = path.with_name(path.name + ".deid")
    with opener(path, "rb") as source, (gzip.open(temporary, "wb", compresslevel=1) if compressed else temporary.open("wb")) as out:
        source.read(len(prefix))
        out.write(prefix)
        shutil.copyfileobj(source, out, CHUNK)
    temporary.replace(path)
    return removed


def _deidentify_nrrd(path: Path) -> list[str]:
    header, data_start = _text_header(path, b"\n\n")
    lines = header.splitlines()
    kept, removed = [lines[0]], []
    for line in lines[1:]:
        if line.startswith("#"):
            if line.strip() not in NRRD_BOILERPLATE and "comments" not in removed:
                removed.append("comments")
            continue
        if ":=" in line:
            key = line.split(":=", 1)[0]
            if NRRD_KEYS.fullmatch(key):
                kept.append(line)
            else:
                removed.append(key)
            continue
        name = line.split(":", 1)[0].strip().lower()
        if name in NRRD_FIELDS:
            kept.append(line)
        else:
            removed.append(name)
    if not removed:
        return []
    _rewrite_header(path, ("\n".join(kept) + "\n\n").encode(), data_start)
    return removed


def _deidentify_metaimage(path: Path) -> list[str]:
    fields, data_start = _metaimage_header(path)
    kept = [(key, value) for key, value in fields if key in METAIMAGE_FIELDS]
    removed = [key for key, _ in fields if key not in METAIMAGE_FIELDS]
    if not removed:
        return []
    header = "".join(f"{key} = {value}\n" for key, value in kept if key != "ElementDataFile") + "ElementDataFile = LOCAL\n"
    _rewrite_header(path, header.encode(), data_start)
    return removed


def _rewrite_header(path: Path, header: bytes, data_start: int) -> None:
    temporary = path.with_name(path.name + ".deid")
    with path.open("rb") as source, temporary.open("wb") as out:
        out.write(header)
        source.seek(data_start)
        shutil.copyfileobj(source, out, CHUNK)
    temporary.replace(path)


def _int32(data: bytes, endian: str) -> int:
    return struct.unpack_from(endian + "i", data, 0)[0] if len(data) >= 4 else 0


def _text_header(path: Path, end: bytes) -> tuple[str, int]:
    """A text header ending at `end`, and where the data after it begins."""
    with path.open("rb") as file:
        head = file.read(HEADER_LIMIT)
    stop = head.find(end)
    if stop < 0:
        raise UploadRejected(f"{path.name} has no complete header")
    return head[:stop].decode("latin-1"), stop + len(end)


def _metaimage_header(path: Path) -> tuple[list[tuple[str, str]], int]:
    """A MetaImage header's fields, in order, up to ElementDataFile, and where the data begins."""
    with path.open("rb") as file:
        head = file.read(HEADER_LIMIT)
    fields, position = [], 0
    while position < len(head):
        end = head.find(b"\n", position)
        if end < 0:
            break
        key, _, value = head[position:end].decode("latin-1").partition("=")
        fields.append((key.strip(), value.strip()))
        position = end + 1
        if key.strip() == "ElementDataFile":
            return fields, position
    raise UploadRejected(f"{path.name} is not a MetaImage file (no ElementDataFile)")
