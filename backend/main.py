from contextlib import asynccontextmanager
from pathlib import Path
from datetime import datetime, timezone
from typing import Literal
import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
import uuid

import nibabel as nib
import pydicom
import SimpleITK as sitk
import torch
from fastapi import Body, FastAPI, UploadFile, File, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from pydicom.multival import MultiValue

from . import security
from .film import FilmEncoder
from .imaging import WINDOWS, encode_png, forget_volumes, open_volume, read_labels, render_slice
from .jobs import JobManager
from .presentation import export_presentation, page_document
from .samples import SAMPLES, fetch_sample
from .scene import build_scene
from .segmentation import MODEL_NAME, get_segmenter
from .settings import BASE_DIR, settings
from .uploads import UploadRejected, check_content, decoded_bytes, deidentify, scan

DATA_DIR = settings.data_dir
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
CATALOG_PATH = DATA_DIR / "catalog.json"
SAMPLES_DIR = RAW_DIR / "_samples"
FRONTEND_DIR = BASE_DIR / "frontend"
PRESENT_DIR = FRONTEND_DIR / "heart-explorer" / "dist"  # the built React app

RAW_DIR.mkdir(parents=True, exist_ok=True)
PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

IMAGE_FORMATS = {
    ".dcm": "DICOM",
    ".nii.gz": "NIfTI",
    ".nii": "NIfTI",
    ".nrrd": "NRRD",
    ".mha": "MetaImage",
}
SAFE_FILENAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,199}")
CHUNK_SIZE = 1024 * 1024

# Technical DICOM tags only: patient and study identifiers are never returned.
DICOM_FIELDS = (
    "Modality",
    "Manufacturer",
    "Rows",
    "Columns",
    "NumberOfFrames",
    "PixelSpacing",
    "SliceThickness",
    "ImagePositionPatient",
    "ImageOrientationPatient",
    "BitsAllocated",
    "PhotometricInterpretation",
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("medverse")

audit = security.AuditLog(settings.audit_log)
# De-identified DICOM UIDs are hashed with this installation's secret, so they cannot be reversed.
UID_SALT = hashlib.sha256(security.load_secret(settings.secret_path) + b"dicom-uid").digest()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not security.is_loopback(settings.host):
        raise RuntimeError(
            f"Refusing to listen on {settings.host}: the API has no sign-in, so it answers this machine "
            "only. Listen on 127.0.0.1 and reach it through an SSH tunnel or port forwarding"
        )
    logger.info("MedVerse XR API %s: this machine only", app.version)
    yield
    with _live_lock:
        if _film["encoder"]:
            _film["encoder"].cancel()
    jobs.shutdown()


app = FastAPI(
    title="MedVerse XR API",
    description="Healthcare imaging and 3D visualization backend",
    version="0.3.0",
    lifespan=lifespan,
    docs_url="/docs" if settings.docs else None,
    redoc_url="/redoc" if settings.docs else None,
    openapi_url="/openapi.json" if settings.docs else None,
)

# Added first, so it runs inside CORS.
app.add_middleware(
    security.SecurityMiddleware,
    audit=audit,
    max_upload=settings.max_upload_bytes,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
)

# The browser client is served from the same origin, so it needs no CORS or build step.
app.mount("/viewer", StaticFiles(directory=FRONTEND_DIR, html=True), name="viewer")

_catalog_lock = threading.Lock()
jobs = JobManager(settings.jobs_path)


class DatasetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    modality: str = Field(default="CT", max_length=16)
    source: str = Field(default="", max_length=500)


class SegmentRequest(BaseModel):
    file: str | None = None  # defaults to the dataset's first file
    phases: Literal["all", "first"] = "all"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _load_catalog() -> dict:
    if not CATALOG_PATH.exists():
        return {}
    return json.loads(CATALOG_PATH.read_text())


def _save_catalog(catalog: dict) -> None:
    tmp_path = CATALOG_PATH.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(catalog, indent=2))
    os.replace(tmp_path, CATALOG_PATH)


def _get_dataset(catalog: dict, dataset_id: str) -> dict:
    dataset = catalog.get(dataset_id)
    if dataset is None:
        raise HTTPException(404, f"Unknown dataset: {dataset_id}")
    return dataset


def _image_format(filename: str) -> str | None:
    lower = filename.lower()
    for suffix, label in IMAGE_FORMATS.items():
        if lower.endswith(suffix):
            return label
    return None


def _validate_filename(filename: str | None) -> str:
    name = Path(filename or "").name
    if not SAFE_FILENAME.fullmatch(name) or _image_format(name) is None:
        allowed = ", ".join(IMAGE_FORMATS)
        raise HTTPException(400, f"Unsupported file {filename!r}; allowed types: {allowed}")
    return name


def _write_upload(upload: UploadFile, destination: Path, budget: int) -> int:
    """Copy an upload to disk; at most the size limit, and `budget` bytes left in its dataset."""
    size = 0
    with destination.open("xb") as out:
        while chunk := upload.file.read(CHUNK_SIZE):
            size += len(chunk)
            if size > settings.max_upload_bytes:
                raise HTTPException(413, f"{destination.name} exceeds the upload size limit")
            if size > budget:
                raise HTTPException(413, "The dataset would exceed its size limit")
            out.write(chunk)
    return size


def _accept_image(path: Path, who: str, dataset_id: str) -> dict:
    """Check, scan and de-identify a stored image; its metadata. Raises 422 if it cannot be kept."""
    image_format = _image_format(path.name)
    try:
        check_content(path, image_format)
        scan(path, settings.scan_command, settings.scan_timeout_s)
        removed = deidentify(path, image_format, UID_SALT)
    except UploadRejected as exc:
        raise HTTPException(422, str(exc)) from exc
    except (OSError, ValueError, pydicom.errors.InvalidDicomError) as exc:
        raise HTTPException(422, f"Could not read {path.name} as {image_format}") from exc
    metadata = _read_metadata(path)  # rejects files that do not parse as their format
    if decoded_bytes(metadata) > settings.max_image_bytes:
        raise HTTPException(413, f"{path.name} would take more memory to open than this server allows")
    audit.record(event="image accepted", who=who, dataset=dataset_id, file=path.name, deidentified=removed)
    return metadata


def _who(request: Request) -> str:
    """Where a request came from, for the audit log (there is no sign-in)."""
    return request.client.host if request.client else "unknown"


def _plain(value):
    if isinstance(value, MultiValue):
        return [_plain(item) for item in value]
    if isinstance(value, float):
        return float(value)
    if isinstance(value, int):
        return int(value)
    return str(value)


def _read_metadata(path: Path) -> dict:
    image_format = _image_format(path.name)
    try:
        if image_format == "DICOM":
            ds = pydicom.dcmread(path, stop_before_pixels=True)
            tags = {field: _plain(ds.get(field)) for field in DICOM_FIELDS if field in ds}
            return {
                "format": image_format,
                "transfer_syntax": ds.file_meta.TransferSyntaxUID.name,
                "tags": tags,
            }

        reader = sitk.ImageFileReader()
        reader.SetFileName(str(path))
        reader.ReadImageInformation()
        return {
            "format": image_format,
            "dimension": reader.GetDimension(),
            "size": list(reader.GetSize()),
            "spacing": list(reader.GetSpacing()),
            "origin": list(reader.GetOrigin()),
            "direction": list(reader.GetDirection()),
            "pixel_type": sitk.GetPixelIDValueAsString(reader.GetPixelID()),
            "components_per_pixel": reader.GetNumberOfComponents(),
        }
    except Exception as exc:
        raise HTTPException(422, f"Could not read {path.name} as {image_format}") from exc


def _query_gpus() -> list[dict]:
    fields = "index,name,driver_version,memory.total,memory.used,utilization.gpu,temperature.gpu"
    result = subprocess.run(
        ["nvidia-smi", f"--query-gpu={fields}", "--format=csv,noheader,nounits"],
        capture_output=True,
        text=True,
        check=True,
        timeout=10,
    )

    def number(value: str) -> int | None:
        return int(value) if value.isdigit() else None

    gpus = []
    for line in result.stdout.strip().splitlines():
        index, name, driver, total, used, utilization, temperature = (
            value.strip() for value in line.split(",")
        )
        gpus.append({
            "index": int(index),
            "name": name,
            "driver_version": driver,
            "memory_total_mib": number(total),
            "memory_used_mib": number(used),
            "utilization_percent": number(utilization),
            "temperature_c": number(temperature),
        })
    return gpus


def _segment(dataset: dict, source: Path, phases: str, progress) -> dict:
    output_dir = PROCESSED_DIR / dataset["id"]
    labels_dir = output_dir / "labels"
    labels_dir.mkdir(parents=True, exist_ok=True)
    for stale in labels_dir.glob("phase_*.nii.gz"):
        stale.unlink()

    progress(0.02, "Reading CT volume")
    frames = open_volume(source).frames  # shared with the slice viewer's cache
    if phases == "first":
        frames = frames[:1]
    progress(0.08, "Loading AI model")
    segmenter = get_segmenter()

    label_maps = []
    for index, frame in enumerate(frames):
        progress(0.1 + 0.5 * index / len(frames), f"AI segmentation: phase {index + 1} of {len(frames)}")
        labels, affine = segmenter(frame)
        nib.save(nib.Nifti1Image(labels, affine), labels_dir / f"phase_{index:02d}.nii.gz")
        label_maps.append((labels, affine))

    # A new file name per run stops viewers from showing a cached copy of an older scene.
    usd_path = output_dir / f"scene-{datetime.now(timezone.utc):%Y%m%d-%H%M%S}.usd"
    scene = build_scene(
        label_maps,
        usd_path,
        dataset["name"],
        progress=lambda fraction, message: progress(0.6 + 0.38 * fraction, message),
    )
    for old_scene in output_dir.glob("scene-*"):
        if old_scene.stem != usd_path.stem:
            old_scene.unlink()
    scene.update(dataset_id=dataset["id"], source_file=source.name, model=MODEL_NAME, created_at=_now())
    (output_dir / "scene.json").write_text(json.dumps(scene, indent=2))

    with _catalog_lock:
        catalog = _load_catalog()
        catalog[dataset["id"]]["scene"] = {
            "created_at": scene["created_at"],
            "phases": scene["phases"],
            "structures": len(scene["structures"]),
        }
        _save_catalog(catalog)
    return scene


def _dataset_file(dataset: dict, filename: str | None, default: str | None = None) -> Path:
    names = [entry["name"] for entry in dataset["files"]]
    if not names:
        raise HTTPException(409, "Dataset has no image files yet")
    filename = filename or (default if default in names else names[0])
    if filename not in names:
        raise HTTPException(404, f"Unknown file in dataset {dataset['id']}: {filename}")
    return RAW_DIR / dataset["id"] / filename


def _open_slices(dataset_id: str, filename: str | None):
    """Open a dataset's CT for slicing, with the label folder when its scene was built from that file."""
    with _catalog_lock:
        dataset = _get_dataset(_load_catalog(), dataset_id)
    scene_path = PROCESSED_DIR / dataset_id / "scene.json"
    scene = json.loads(scene_path.read_text()) if scene_path.exists() else {}
    source = _dataset_file(dataset, filename, default=scene.get("source_file"))
    try:
        volume = open_volume(source)
    except RuntimeError as exc:
        raise HTTPException(422, f"Could not read {source.name} as an image volume") from exc
    labels_dir = PROCESSED_DIR / dataset_id / "labels" if scene.get("source_file") == source.name else None
    return volume, source.name, labels_dir


def _latest_presentation(catalog: dict) -> str:
    """The dataset whose presentation was built most recently."""
    ready = [dataset for dataset in catalog.values() if dataset.get("presentation")]
    if not ready:
        raise HTTPException(404, "No presentation yet; create one from the viewer")
    return max(ready, key=lambda dataset: dataset["presentation"]["created_at"])["id"]


def _presentation_dir(dataset_id: str) -> Path:
    """A dataset's presentation folder; "latest" is the one built most recently."""
    with _catalog_lock:
        catalog = _load_catalog()
    if dataset_id == "latest":
        dataset_id = _latest_presentation(catalog)
    _get_dataset(catalog, dataset_id)
    folder = PROCESSED_DIR / dataset_id / "presentation"
    if not (folder / "presentation.json").exists():
        raise HTTPException(404, f"No presentation for dataset {dataset_id} yet; create one from the viewer")
    return folder


def _load_scene(dataset_id: str) -> dict:
    with _catalog_lock:
        _get_dataset(_load_catalog(), dataset_id)
    scene_path = PROCESSED_DIR / dataset_id / "scene.json"
    if not scene_path.exists():
        raise HTTPException(404, f"No 3D scene for dataset {dataset_id} yet; run segmentation first")
    scene = json.loads(scene_path.read_text())
    # The presentation export adds the RTX showcase scene (backend.showcase) for Omniverse.
    showcase = PROCESSED_DIR / dataset_id / "presentation" / "showcase.json"
    if showcase.exists():
        scene["showcase"] = json.loads(showcase.read_text())
    return scene


@app.get("/")
def root():
    return {
        "service": "MedVerse XR API",
        "version": app.version,
        "docs": "/docs",
        "viewer": "/viewer/",
        "endpoints": ["/api/health", "/api/gpus", "/api/samples", "/api/datasets", "/api/jobs"],
    }


@app.get("/api/health")
def health():
    """Liveness, for a supervisor or load balancer: answers whenever the process does."""
    return {"status": "ok", "time": _now(), "version": app.version}


@app.get("/api/ready")
def ready():
    """Whether the service can do its work, and what is missing if not (503)."""
    checks = {}
    try:
        with _catalog_lock:
            _load_catalog()
        checks["catalog"] = "ok"
    except (OSError, ValueError) as exc:
        checks["catalog"] = f"unreadable: {exc}"
    free = shutil.disk_usage(DATA_DIR).free
    checks["disk"] = "ok" if free >= settings.min_free_disk_bytes else f"only {free / 1024**3:.1f} GB free"
    checks["gpu"] = "ok" if torch.cuda.is_available() else "CUDA unavailable: segmentation would run on the CPU"
    checks["frontend"] = "ok" if (PRESENT_DIR / "index.html").exists() else "Heart Explorer not built"
    failing = {name: state for name, state in checks.items() if state != "ok" and name != "gpu"}
    body = {
        "ready": not failing,
        "checks": checks,
        "access": "this machine only",
        "malware_scanner": bool(settings.scan_command),
        "jobs_waiting": jobs.busy(),
        "free_disk_gb": round(free / 1024**3, 1),
    }
    return Response(json.dumps(body), status_code=200 if not failing else 503, media_type="application/json")


@app.get("/api/gpus")
def gpus():
    # nvidia-smi reports usage across all processes, including the Omniverse renderer.
    try:
        devices = _query_gpus()
    except (OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(503, f"nvidia-smi unavailable: {exc}") from exc
    return {
        "torch": torch.__version__,
        "cuda_runtime": torch.version.cuda,
        "cuda_available": torch.cuda.is_available(),
        "gpus": devices,
    }


@app.get("/api/datasets")
def list_datasets():
    with _catalog_lock:
        return list(_load_catalog().values())


@app.post("/api/datasets", status_code=201)
def register_dataset(payload: DatasetCreate):
    dataset_id = uuid.uuid4().hex[:12]
    dataset = {"id": dataset_id, **payload.model_dump(), "created_at": _now(), "files": []}
    with _catalog_lock:
        catalog = _load_catalog()
        catalog[dataset_id] = dataset
        _save_catalog(catalog)
    (RAW_DIR / dataset_id).mkdir(exist_ok=True)
    return dataset


@app.get("/api/datasets/{dataset_id}")
def get_dataset(dataset_id: str):
    with _catalog_lock:
        return _get_dataset(_load_catalog(), dataset_id)


@app.delete("/api/datasets/{dataset_id}")
def delete_dataset(request: Request, dataset_id: str):
    """Delete a dataset for good: its images, AI labels, scenes and presentation."""
    if jobs.busy(dataset_id):
        raise HTTPException(409, "A job for this dataset is queued or running; delete it once that has finished")
    with _catalog_lock:
        catalog = _load_catalog()
        dataset = _get_dataset(catalog, dataset_id)
        del catalog[dataset_id]
        _save_catalog(catalog)
    for folder in (RAW_DIR / dataset_id, PROCESSED_DIR / dataset_id):
        forget_volumes(folder)
        shutil.rmtree(folder, ignore_errors=True)
    audit.record(event="dataset deleted", who=_who(request), dataset=dataset_id, files=len(dataset["files"]))
    return {"deleted": dataset_id}


@app.post("/api/datasets/{dataset_id}/files", status_code=201)
def upload_files(request: Request, dataset_id: str, files: list[UploadFile] = File(...)):
    """Add image files to a dataset. Each is checked to be the format its name claims and
    self-contained, scanned if a malware scanner is configured, and de-identified before it is kept."""
    with _catalog_lock:
        dataset = _get_dataset(_load_catalog(), dataset_id)
    if len(files) > settings.max_files_per_upload:
        raise HTTPException(413, f"At most {settings.max_files_per_upload} files per upload")
    incoming = int(request.headers.get("content-length") or 0)
    if shutil.disk_usage(RAW_DIR).free - incoming < settings.min_free_disk_bytes:
        raise HTTPException(507, "Not enough free disk space on the server for this upload")

    target_dir = RAW_DIR / dataset_id
    target_dir.mkdir(exist_ok=True)
    names = [_validate_filename(upload.filename) for upload in files]
    if len(set(names)) != len(names):
        raise HTTPException(400, "Duplicate file names in upload")
    existing = [name for name in names if (target_dir / name).exists()]
    if existing:
        raise HTTPException(409, f"Files already exist: {', '.join(existing)}")

    budget = settings.max_dataset_bytes - sum(entry.get("size_bytes", 0) for entry in dataset["files"])
    who = _who(request)
    saved = []
    try:
        for upload, name in zip(files, names):
            destination = target_dir / name
            size = _write_upload(upload, destination, budget)
            budget -= size
            metadata = _accept_image(destination, who, dataset_id)
            saved.append({
                "name": name,
                "format": _image_format(name),
                "size_bytes": destination.stat().st_size,
                "uploaded_at": _now(),
                "metadata": metadata,
            })
    except Exception:
        for name in names:
            (target_dir / name).unlink(missing_ok=True)
            (target_dir / f"{name}.deid").unlink(missing_ok=True)
        raise

    with _catalog_lock:
        catalog = _load_catalog()
        catalog[dataset_id]["files"].extend(
            {key: value for key, value in entry.items() if key != "metadata"} for entry in saved
        )
        _save_catalog(catalog)
    return saved


@app.get("/api/datasets/{dataset_id}/files/{filename}/metadata")
def file_metadata(dataset_id: str, filename: str):
    with _catalog_lock:
        dataset = _get_dataset(_load_catalog(), dataset_id)
    if filename not in {entry["name"] for entry in dataset["files"]}:
        raise HTTPException(404, f"Unknown file in dataset {dataset_id}: {filename}")
    return _read_metadata(RAW_DIR / dataset_id / filename)


@app.get("/api/samples")
def list_samples():
    return [{"id": sample_id, **sample} for sample_id, sample in SAMPLES.items()]


@app.post("/api/samples/{sample_id}/import", status_code=202)
def import_sample(request: Request, sample_id: str):
    sample = SAMPLES.get(sample_id)
    if sample is None:
        raise HTTPException(404, f"Unknown sample: {sample_id}")
    who = _who(request)
    dataset = register_dataset(DatasetCreate(
        name=sample["name"],
        description=sample["description"],
        modality=sample["modality"],
        source=sample["url"],
    ))

    def task(progress):
        destination = RAW_DIR / dataset["id"] / sample["filename"]
        fetch_sample(sample, SAMPLES_DIR, destination, progress)
        progress(0.95, "Checking the image")
        metadata = _accept_image(destination, who, dataset["id"])
        entry = {
            "name": destination.name,
            "format": _image_format(destination.name),
            "size_bytes": destination.stat().st_size,
            "uploaded_at": _now(),
        }
        with _catalog_lock:
            catalog = _load_catalog()
            catalog[dataset["id"]]["files"].append(entry)
            _save_catalog(catalog)
        return {"file": entry, "metadata": metadata}

    return {"dataset": dataset, "job": jobs.submit("import", dataset["id"], task)}


def _main_series_file(dataset: dict) -> str | None:
    """For a dataset of DICOM files, a file of its largest series: a folder of DICOM often holds a few
    images besides the scan (a scout, a dose report), which the AI should not segment."""
    folder = RAW_DIR / dataset["id"]
    names = {entry["name"] for entry in dataset["files"] if _image_format(entry["name"]) == "DICOM"}
    if not names:
        return None
    largest = []
    for series in sitk.ImageSeriesReader.GetGDCMSeriesIDs(str(folder)) or ():
        files = [Path(file).name for file in sitk.ImageSeriesReader.GetGDCMSeriesFileNames(str(folder), series)]
        if len(files) > len(largest):
            largest = [name for name in files if name in names]
    return largest[0] if largest else None


@app.post("/api/datasets/{dataset_id}/segment", status_code=202)
def segment_dataset(dataset_id: str, request: SegmentRequest):
    with _catalog_lock:
        dataset = _get_dataset(_load_catalog(), dataset_id)
    source = _dataset_file(dataset, request.file or _main_series_file(dataset))
    return jobs.submit("segmentation", dataset_id, lambda progress: _segment(dataset, source, request.phases, progress))


@app.get("/api/datasets/{dataset_id}/scene")
def get_scene(dataset_id: str):
    return _load_scene(dataset_id)


@app.get("/api/datasets/{dataset_id}/scene.usd")
def download_scene(dataset_id: str):
    scene = _load_scene(dataset_id)
    return FileResponse(scene["usd_path"], media_type="application/octet-stream", filename=f"{dataset_id}.usd")


@app.get("/api/datasets/{dataset_id}/scene.glb")
def download_scene_glb(dataset_id: str):
    scene = _load_scene(dataset_id)
    if not scene.get("glb_path"):
        raise HTTPException(404, f"The scene for dataset {dataset_id} has no browser copy; run segmentation again")
    return FileResponse(scene["glb_path"], media_type="model/gltf-binary", filename=f"{dataset_id}.glb")


@app.get("/api/datasets/{dataset_id}/volume")
def get_volume(dataset_id: str, file: str | None = None):
    """Geometry for the slice viewer. The first call for a file reads it, which takes a few seconds."""
    volume, filename, labels_dir = _open_slices(dataset_id, file)
    return {
        "file": filename,
        "phases": len(volume.frames),
        "bounds_ras_mm": volume.bounds.round(2).tolist(),
        "pixel_mm": round(volume.pixel_mm, 3),
        "slices": volume.slices,
        "windows": {name: {"width": width, "level": level} for name, (width, level) in WINDOWS.items()},
        "labels": bool(labels_dir and any(labels_dir.glob("phase_*.nii.gz"))),
    }


@app.get("/api/datasets/{dataset_id}/slice.png")
def get_slice(
    dataset_id: str,
    view: Literal["axial", "coronal", "sagittal"] = "axial",
    index: int | None = None,
    phase: int = 0,
    window: Literal["cardiac", "soft_tissue", "lung", "bone"] = "cardiac",
    labels: bool = True,
    structures: str | None = None,
    file: str | None = None,
):
    """A CT slice as PNG, with the AI labels outlined. `index` defaults to the middle slice;
    `structures` is a comma-separated list of structure keys to draw, all by default."""
    volume, _, labels_dir = _open_slices(dataset_id, file)
    count = volume.slices[view]
    index = count // 2 if index is None else index
    if not 0 <= index < count:
        raise HTTPException(422, f"index must be between 0 and {count - 1} for {view} slices")
    if not 0 <= phase < len(volume.frames):
        raise HTTPException(422, f"phase must be between 0 and {len(volume.frames) - 1}")
    label_image = None
    if labels and labels_dir:
        try:
            label_image = read_labels(labels_dir / f"phase_{phase:02d}.nii.gz")
        except (OSError, RuntimeError):
            pass  # this phase was not segmented, or a new segmentation is replacing it
    keys = set(structures.split(",")) if structures is not None else None
    image = render_slice(volume, view, index, phase, window, label_image, keys)
    return Response(encode_png(image), media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.post("/api/datasets/{dataset_id}/presentation", status_code=202)
def create_presentation(dataset_id: str):
    """Build the Heart Explorer for a segmented dataset (job); it opens at /present/{dataset_id}/."""
    with _catalog_lock:
        dataset = _get_dataset(_load_catalog(), dataset_id)
    scene = _load_scene(dataset_id)
    output_dir = PROCESSED_DIR / dataset_id

    def task(progress):
        manifest = export_presentation(
            dataset,
            scene,
            output_dir / "labels",
            RAW_DIR / dataset_id / scene["source_file"],
            output_dir / "presentation",
            progress,
        )
        url = f"/present/{dataset_id}/"
        with _catalog_lock:
            catalog = _load_catalog()
            catalog[dataset_id]["presentation"] = {"created_at": manifest["created_at"], "url": url}
            _save_catalog(catalog)
        return {"url": url}

    return jobs.submit("presentation", dataset_id, task)


# Live link between the Heart Explorer page and the Omniverse app: the page posts what it shows,
# the MedVerse extension follows it in RTX and posts back frames. In memory, for one presenter on
# this machine (the API listens on 127.0.0.1 only).
LIVE_FRAME_LIMIT = 20 * 1024 * 1024
LIVE_WAIT_LIMIT = 2.0  # seconds a request may wait for the next view or frame
_live: dict = {
    "state": None, "seq": 0, "kit_seen": 0.0, "note": "",
    "frame": None, "frame_seq": 0, "frame_state": 0, "render_ms": 0.0, "pass": 1, "passes": 1,
}
_live_lock = threading.Lock()
_new_view = threading.Condition(_live_lock)  # for the extension, waiting in a worker thread


class _Signal:
    """Wakes the requests waiting in the event loop, as each new frame arrives."""

    def __init__(self):
        self._waiting: set[asyncio.Future] = set()

    async def wait(self, timeout: float) -> bool:
        arrived = asyncio.get_running_loop().create_future()
        self._waiting.add(arrived)
        try:
            await asyncio.wait_for(arrived, timeout)
            return True
        except TimeoutError:
            return False
        finally:
            self._waiting.discard(arrived)

    def fire(self) -> None:
        for arrived in self._waiting:
            if not arrived.done():
                arrived.set_result(None)


_new_frame = _Signal()  # for the page
# A film of the RTX view, asked for by the page (its view's `film`, an id) and rendered by the
# extension a frame at a time; only the latest is kept.
FILM_DIR = DATA_DIR / "films"
FILM_FPS = 24
_film: dict = {"id": 0, "status": "none", "done": 0, "of": 0, "started": 0.0, "encoder": None, "error": ""}


@app.post("/api/live/state")
def post_live_state(state: dict = Body(...)):
    """The page's view: camera, moment of the beat, look, layers, selection and the like."""
    with _live_lock:
        before = (_live["state"] or {}).get("mode", "off")
        if before == "off" and state.get("mode", "off") != "off":
            _live["frame"] = None  # the view just opened: no frame of an earlier view
        if _film["status"] == "filming" and (state.get("film") != _film["id"] or state.get("mode", "off") == "off"):
            _film["encoder"].cancel()  # the page stopped the film, or closed the view
            _film.update(status="stopped", encoder=None)
        _live["seq"] += 1
        _live["state"] = {**state, "seq": _live["seq"]}
        _new_view.notify_all()
        return {"seq": _live["seq"]}


@app.get("/api/live/state")
def get_live_state(after: int = 0, note: str = "", wait: float = 0.0):
    """For the extension: the page's latest view unless it is `after`, the one the extension has,
    else 204; after a restart of the backend the extension's may be the higher. With `wait`, holds
    the request up to that many seconds for the page's next view, which then goes straight to the
    extension. Polling marks Omniverse as connected; `note` is its status, for the page."""
    with _live_lock:
        _live["note"] = note[:200]
        _live["kit_seen"] = time.time()
        _new_view.wait_for(lambda: _live["state"] is not None and _live["seq"] != after, min(max(wait, 0.0), LIVE_WAIT_LIMIT))
        _live["kit_seen"] = time.time()
        if _live["state"] is None or _live["seq"] == after:
            return Response(status_code=204)
        return _live["state"]


@app.post("/api/live/frame")
async def post_live_frame(
    request: Request,
    state: int = 0,
    render_ms: float = 0.0,
    pass_: int = Query(1, alias="pass"),
    passes: int = 1,
    after: int = -1,
    note: str = "",
    film: int = 0,
    index: int = 0,
    of: int = 0,
):
    """For the extension: an RTX frame (PNG or JPEG) of the view `state`; a path-traced still
    arrives in `passes` pictures, each with more light gathered. With `after`, sending a frame also
    polls, as GET /api/live/state does: the reply brings the page's view if it is not `after`.

    A JPEG frame `index` of `of` of the film `film` is also shown as the latest frame; the reply's
    `filming` is whether to go on (the page may have stopped it)."""
    data = await request.body()
    if not data or len(data) > LIVE_FRAME_LIMIT:
        raise HTTPException(413, "The frame is empty or too large")
    with _live_lock:
        _live.update(
            frame=data, frame_seq=_live["frame_seq"] + 1, frame_state=state, render_ms=render_ms, passes=passes
        )
        _live["pass"] = pass_
        reply = {"frame": _live["frame_seq"]}
        if after >= 0:
            _live.update(kit_seen=time.time(), note=note[:200])
            other = _live["state"] is not None and _live["seq"] != after
            reply["state"] = _live["state"] if other else None
        encoder = _film_encoder(film, index, of) if film else None
    _new_frame.fire()
    if film:
        reply["filming"] = encoder is not None and await run_in_threadpool(encoder.add, data)
        if reply["filming"] and index == of - 1:
            threading.Thread(target=_finish_film, args=(film, encoder), daemon=True).start()
    return reply


def _film_encoder(film: int, index: int, of: int) -> FilmEncoder | None:
    """Under the lock: the encoder to give frame `index` of `film` to, started with its first
    frame; None when the page no longer wants the film or the frame is out of turn."""
    if index == 0:
        if _film["status"] == "filming":
            _film["encoder"].cancel()
            _film.update(status="stopped", encoder=None)
        if film != (_live["state"] or {}).get("film"):
            return None
        for old in FILM_DIR.glob("*"):  # only the latest film is kept
            old.unlink(missing_ok=True)
        encoder = FilmEncoder(FILM_DIR / f"{film}.mp4", FILM_FPS)
        _film.update(id=film, status="filming", done=0, of=of, started=time.time(), encoder=encoder, error="")
    if _film["id"] != film or _film["status"] != "filming" or index != _film["done"]:
        return None
    _film["done"] = index + 1
    if _film["done"] == of:
        _film["status"] = "encoding"
    return _film["encoder"]


def _finish_film(film: int, encoder: FilmEncoder) -> None:
    made = encoder.finish()
    with _live_lock:
        if _film["id"] == film and _film["status"] == "encoding":
            _film.update(status="ready" if made else "failed", encoder=None, error="" if made else encoder.error)


@app.get("/api/live/film")
def get_live_film():
    """The latest film of the RTX view, an MP4, once it is made."""
    with _live_lock:
        path = FILM_DIR / f"{_film['id']}.mp4"
        ready = _film["status"] == "ready" and path.exists()
    if not ready:
        raise HTTPException(404, "No film yet")
    return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": "no-store"})


@app.get("/api/live/frame")
async def get_live_frame(after: int = -1, wait: float = 0.0):
    """The newest RTX frame; with `after` (the frame the page shows) and `wait`, the next one,
    sent the moment it arrives, or 204 if none comes within `wait` seconds. The headers say which
    frame it is, the page's view it shows, and its pass of a path-traced still."""
    deadline = time.monotonic() + min(max(wait, 0.0), LIVE_WAIT_LIMIT)
    while True:
        with _live_lock:
            data = _live["frame"]
            if data and _live["frame_seq"] != after:
                headers = {
                    "Cache-Control": "no-store",
                    "X-Frame": str(_live["frame_seq"]),
                    "X-State": str(_live["frame_state"]),
                    "X-Render-Ms": f"{_live['render_ms']:.0f}",
                    "X-Pass": str(_live["pass"]),
                    "X-Passes": str(_live["passes"]),
                }
                break
        left = deadline - time.monotonic()
        if after < 0:
            raise HTTPException(404, "No RTX frame yet")
        if left <= 0 or not await _new_frame.wait(left):
            return Response(status_code=204)
    kind = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
    return Response(data, media_type=kind, headers=headers)


@app.get("/api/live/status")
def get_live_status():
    """Whether Omniverse is following (it polled in the last 3 s), and the newest frame and view."""
    with _live_lock:
        return {
            "omniverse": time.time() - _live["kit_seen"] < 3,
            "frame": _live["frame_seq"] if _live["frame"] else 0,
            "frame_state": _live["frame_state"],
            "state": _live["seq"],
            "render_ms": _live["render_ms"],
            "pass": _live["pass"],
            "passes": _live["passes"],
            "note": _live["note"],
            "film": {
                "id": _film["id"],
                "status": _film["status"],  # none, filming, encoding, ready, stopped or failed
                "done": _film["done"],
                "of": _film["of"],
                "elapsed": round(time.time() - _film["started"], 1) if _film["started"] else 0.0,
            },
        }


@app.get("/present/", include_in_schema=False)
def present_latest():
    with _catalog_lock:
        dataset_id = _latest_presentation(_load_catalog())
    return RedirectResponse(f"/present/{dataset_id}/")


@app.get("/present/{dataset_id}/", include_in_schema=False)
def present_page(dataset_id: str):
    _presentation_dir(dataset_id)
    page = PRESENT_DIR / "index.html"
    if not page.exists():
        raise HTTPException(503, "The Heart Explorer is not built yet: run npm install and npm run build in frontend/heart-explorer")
    return HTMLResponse(page_document(page.read_text()))


@app.get("/present/{dataset_id}/data/patients.json", include_in_schema=False)
def present_patients(dataset_id: str):
    """The patients a presentation page can switch to: its own first, then the others."""
    with _catalog_lock:
        catalog = _load_catalog()
    current = _latest_presentation(catalog) if dataset_id == "latest" else dataset_id
    _presentation_dir(current)
    others = sorted(
        (dataset for dataset in catalog.values() if dataset.get("presentation") and dataset["id"] != current),
        key=lambda dataset: dataset["presentation"]["created_at"],
        reverse=True,
    )
    patients = []
    for patient_id in [current, *(dataset["id"] for dataset in others)]:
        manifest = json.loads((PROCESSED_DIR / patient_id / "presentation" / "presentation.json").read_text())
        patients.append({
            "id": patient_id,
            "title": manifest["title"],
            "description": manifest.get("description", ""),
            "phases": manifest["phases"],
            "base": "data/" if patient_id == current else f"/present/{patient_id}/data/",
        })
    return {"patients": patients}


@app.get("/present/{dataset_id}/{path:path}", include_in_schema=False)
def present_file(dataset_id: str, path: str):
    """The page's script, and its data from the dataset's presentation folder under data/."""
    base, name = (_presentation_dir(dataset_id), path[5:]) if path.startswith("data/") else (PRESENT_DIR, path)
    file = (base / name).resolve()
    if not file.is_relative_to(base.resolve()) or not file.is_file() or file.name == "index.html":
        raise HTTPException(404, f"Not found: {path}")
    return FileResponse(file)


@app.get("/api/jobs")
def list_jobs():
    return jobs.list()


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404, f"Unknown job: {job_id}")
    return job
