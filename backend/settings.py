"""Deployment settings, from MEDVERSE_* environment variables (see README, Production)."""

from dataclasses import dataclass, field
from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent


def _flag(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    return default if value is None else value.strip().lower() in {"1", "true", "yes", "on"}


def _number(name: str, default: float) -> float:
    value = os.environ.get(name)
    return float(value) if value else default


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("MEDVERSE_DATA_DIR", BASE_DIR / "data")))
    # Browser origins other than the API's own that may call it (comma-separated).
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            origin.strip() for origin in os.environ.get("MEDVERSE_CORS_ORIGINS", "http://localhost:5173").split(",") if origin.strip()
        )
    )
    max_upload_bytes: int = field(default_factory=lambda: int(_number("MEDVERSE_MAX_UPLOAD_MB", 2048) * 1024**2))
    max_dataset_bytes: int = field(default_factory=lambda: int(_number("MEDVERSE_MAX_DATASET_MB", 8192) * 1024**2))
    # Decoded image size: a small compressed file can hold a huge volume.
    max_image_bytes: int = field(default_factory=lambda: int(_number("MEDVERSE_MAX_IMAGE_MB", 6144) * 1024**2))
    max_files_per_upload: int = field(default_factory=lambda: int(_number("MEDVERSE_MAX_FILES", 2000)))
    min_free_disk_bytes: int = field(default_factory=lambda: int(_number("MEDVERSE_MIN_FREE_DISK_MB", 4096) * 1024**2))
    # A malware scanner run on each upload, `{path}` replaced by the file; non-zero exit rejects it.
    # For ClamAV: clamdscan --fdpass --no-summary {path}
    scan_command: str = field(default_factory=lambda: os.environ.get("MEDVERSE_SCAN_COMMAND", "").strip())
    scan_timeout_s: float = field(default_factory=lambda: _number("MEDVERSE_SCAN_TIMEOUT_S", 120))
    docs: bool = field(default_factory=lambda: _flag("MEDVERSE_DOCS", True))
    # The address uvicorn listens on, as scripts/run_backend.sh sets it: the API has no sign-in, so it
    # refuses to start on anything but this machine.
    host: str = field(default_factory=lambda: os.environ.get("MEDVERSE_HOST", "127.0.0.1"))

    @property
    def secret_path(self) -> Path:
        return self.data_dir / "secret.key"

    @property
    def audit_log(self) -> Path:
        return self.data_dir / "logs" / "audit.jsonl"

    @property
    def jobs_path(self) -> Path:
        return self.data_dir / "jobs.json"


settings = Settings()
