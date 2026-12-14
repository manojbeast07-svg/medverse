from pathlib import Path
import hashlib
import os
import shutil
import urllib.request

# Public cardiac CT scans the app can import. Checksums pin the exact files.
SAMPLES = {
    "slicerheart-4d-ct": {
        "name": "SlicerHeart 4D cardiac CT",
        "description": "21-phase 4D cardiac CT of a truncal valve case, from the SlicerHeart testing data.",
        "modality": "CT",
        "url": "https://github.com/SlicerHeart/SlicerHeart/releases/download/TestingData/TruncalValve_4DCT.seq.nrrd",
        "filename": "TruncalValve_4DCT.seq.nrrd",
        "sha256": "7573f1bc7ca92d7d1012eecf98211cfd9939c1d22d87aee1db91c8ab72031cfb",
        "size_mb": 1268,
    },
    "slicer-cta-cardio": {
        "name": "3D Slicer cardiac CTA",
        "description": "Contrast-enhanced chest CT angiography from the 3D Slicer sample data.",
        "modality": "CT",
        "url": "https://github.com/Slicer/SlicerTestingData/releases/download/SHA256/3b0d4eb1a7d8ebb0c5a89cc0504640f76a030b4e869e33ff34c564c3d3b88ad2",
        "filename": "CTA-cardio.nrrd",
        "sha256": "3b0d4eb1a7d8ebb0c5a89cc0504640f76a030b4e869e33ff34c564c3d3b88ad2",
        "size_mb": 64,
    },
}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        while chunk := file.read(8 * 1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def _download(sample: dict, target: Path, progress) -> None:
    partial = target.with_name(target.name + ".part")
    digest = hashlib.sha256()
    with urllib.request.urlopen(sample["url"], timeout=60) as response, partial.open("wb") as out:
        total = int(response.headers.get("Content-Length") or 0)
        received = 0
        while chunk := response.read(1024 * 1024):
            out.write(chunk)
            digest.update(chunk)
            received += len(chunk)
            if total:
                progress(0.9 * received / total, f"Downloading {received // 1_000_000} of {total // 1_000_000} MB")
    if digest.hexdigest() != sample["sha256"]:
        partial.unlink(missing_ok=True)
        raise ValueError(f"Checksum mismatch for {sample['filename']}")
    partial.replace(target)


def fetch_sample(sample: dict, cache_dir: Path, destination: Path, progress) -> None:
    """Download a sample once into cache_dir, verify it and link it to destination."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    cached = cache_dir / sample["filename"]
    progress(0.0, "Checking local copy")
    if not cached.exists() or _sha256(cached) != sample["sha256"]:
        _download(sample, cached, progress)
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(cached, destination)
    except OSError:
        shutil.copyfile(cached, destination)
