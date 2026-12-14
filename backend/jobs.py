from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import json
import logging
import os
import threading
import time
import uuid

logger = logging.getLogger("medverse.jobs")
SAVE_EVERY_S = 2.0  # progress is saved at most this often; changes of status at once
KEEP = 200  # finished jobs kept in the list


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class JobManager:
    """Runs long tasks one at a time (they share the GPU) and tracks their progress. With a path,
    the jobs are kept there too, so their outcome outlives a restart; a job the restart cut
    short is marked as failed."""

    def __init__(self, path: Path | None = None):
        self._jobs: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="medverse-job")
        self._path = path
        self._saved_at = 0.0
        if path and path.exists():
            try:
                saved = json.loads(path.read_text())
            except (OSError, ValueError):
                logger.exception("Could not read the saved jobs in %s", path)
                saved = []
            for job in saved:
                if job["status"] in ("queued", "running"):
                    job.update(status="failed", message="Interrupted: the server restarted", finished_at=_now())
                self._jobs[job["id"]] = job
            self._save(force=True)

    def submit(self, kind: str, dataset_id: str, task) -> dict:
        """Queue task(progress), where progress(fraction, message) reports how far it got."""
        job = {
            "id": uuid.uuid4().hex[:12],
            "kind": kind,
            "dataset_id": dataset_id,
            "status": "queued",
            "progress": 0.0,
            "message": "Waiting for the GPU worker",
            "created_at": _now(),
            "finished_at": None,
            "result": None,
        }
        with self._lock:
            self._jobs[job["id"]] = job
            self._prune()
            self._save(force=True)
        self._executor.submit(self._run, job["id"], task)
        return dict(job)

    def get(self, job_id: str) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def list(self) -> list[dict]:
        with self._lock:
            return [dict(job) for job in self._jobs.values()]

    def busy(self, dataset_id: str | None = None) -> int:
        """Jobs queued or running, for one dataset or all."""
        with self._lock:
            return sum(
                job["status"] in ("queued", "running") and dataset_id in (None, job["dataset_id"])
                for job in self._jobs.values()
            )

    def shutdown(self) -> None:
        """Drop queued jobs; a running one cannot be stopped mid-way and is marked failed on the next start."""
        self._executor.shutdown(wait=False, cancel_futures=True)

    def _update(self, job_id: str, **fields) -> None:
        with self._lock:
            self._jobs[job_id].update(fields)
            self._save(force="status" in fields)

    def _prune(self) -> None:
        finished = [job for job in self._jobs.values() if job["status"] in ("done", "failed")]
        for job in finished[: max(0, len(finished) - KEEP)]:
            del self._jobs[job["id"]]

    def _save(self, force: bool = False) -> None:
        """Under the lock: write the jobs out, at most every SAVE_EVERY_S unless forced."""
        if not self._path or (not force and time.monotonic() - self._saved_at < SAVE_EVERY_S):
            return
        self._saved_at = time.monotonic()
        try:
            temporary = self._path.with_suffix(".tmp")
            temporary.write_text(json.dumps(list(self._jobs.values()), indent=1, default=str))
            os.replace(temporary, self._path)
        except OSError:
            logger.exception("Could not save the jobs to %s", self._path)

    def _run(self, job_id: str, task) -> None:
        self._update(job_id, status="running", message="Starting")

        def progress(fraction: float, message: str) -> None:
            self._update(job_id, progress=round(min(max(fraction, 0.0), 1.0), 3), message=message)

        try:
            result = task(progress)
        except Exception as exc:
            logger.exception("Job %s failed", job_id)
            self._update(job_id, status="failed", message=str(exc), finished_at=_now())
        else:
            self._update(job_id, status="done", progress=1.0, message="Done", result=result, finished_at=_now())
