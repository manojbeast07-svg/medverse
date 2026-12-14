"""Jobs outlive a restart of the backend (backend/jobs.py)."""

import json
import threading

from backend.jobs import JobManager


def test_a_finished_job_is_still_there_after_a_restart(tmp_path):
    path = tmp_path / "jobs.json"
    manager = JobManager(path)
    done = threading.Event()

    def task(progress):
        progress(0.5, "Half way")
        done.set()
        return {"scene": "ready"}

    job = manager.submit("segmentation", "abc", task)
    done.wait(5)
    manager.shutdown()
    manager._executor.shutdown(wait=True)
    restarted = JobManager(path)
    assert restarted.get(job["id"]) | {"finished_at": None, "created_at": None} == {
        "id": job["id"], "kind": "segmentation", "dataset_id": "abc", "status": "done", "progress": 1.0,
        "message": "Done", "created_at": None, "finished_at": None, "result": {"scene": "ready"},
    }


def test_a_job_the_restart_cut_short_is_marked_failed(tmp_path):
    path = tmp_path / "jobs.json"
    path.write_text(json.dumps([{"id": "j1", "kind": "segmentation", "dataset_id": "abc", "status": "running",
                                 "progress": 0.4, "message": "AI segmentation", "created_at": "t", "finished_at": None, "result": None}]))
    job = JobManager(path).get("j1")
    assert (job["status"], job["message"]) == ("failed", "Interrupted: the server restarted")
    assert json.loads(path.read_text())[0]["status"] == "failed"
