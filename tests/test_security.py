"""This-machine-only access, limits and the audit log (backend/security.py), through the API."""

import asyncio
import dataclasses

import pytest
from fastapi.testclient import TestClient

from backend import main, security

LOCAL = ("127.0.0.1", 50000)
REMOTE = ("203.0.113.7", 50000)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    """A catalog and audit records of the test's own."""
    monkeypatch.setattr(main, "CATALOG_PATH", tmp_path / "catalog.json")
    monkeypatch.setattr(main, "RAW_DIR", tmp_path / "raw")
    (tmp_path / "raw").mkdir()
    records = []
    monkeypatch.setattr(main.audit, "record", lambda **fields: records.append(fields))
    return records


def client(address=LOCAL) -> TestClient:
    return TestClient(main.app, client=address, follow_redirects=False)  # no lifespan: the app stays up


def test_this_machine_needs_no_sign_in_and_no_other_is_answered():
    api = client()
    assert api.get("/api/datasets").status_code == 200
    assert api.post("/api/datasets", json={"name": "Scan"}).status_code == 201
    assert api.get("/present/", headers={"Accept": "text/html"}).status_code != 303  # no sign-in page
    for address in (REMOTE, ("10.0.0.5", 50000)):
        refused = client(address).get("/api/datasets")
        assert refused.status_code == 403 and "only its own machine" in refused.json()["detail"]


def test_there_is_no_sign_in_left():
    api = client()
    assert api.get("/login").status_code == 404
    assert api.get("/api/session").status_code == 404
    assert api.post("/api/session", json={"token": "anything"}).status_code in (404, 405)
    assert api.get("/api/datasets", headers={"Authorization": "Bearer anything"}).status_code == 200


def test_the_api_will_not_listen_publicly(monkeypatch):
    monkeypatch.setattr(main, "settings", dataclasses.replace(main.settings, host="0.0.0.0"))
    with pytest.raises(RuntimeError, match="answers this machine only"):
        asyncio.run(main.lifespan(main.app).__aenter__())


def test_every_response_has_security_headers_and_a_request_id():
    response = client().get("/api/datasets")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
    assert len(response.headers["x-request-id"]) == 16


def test_requests_larger_than_their_kind_allows_are_refused():
    huge = b'{"mode": "live", "pad": "' + b"x" * (security.SMALL_BODY + 10) + b'"}'
    response = client().post("/api/live/state", content=huge, headers={"Content-Type": "application/json"})
    assert response.status_code == 413


def test_the_audit_log_says_what_was_done_but_not_the_live_link(isolated):
    api = client()
    api.post("/api/datasets", json={"name": "Scan"})
    api.get("/api/live/status")
    requests = [record for record in isolated if "method" in record]
    assert [(record["client"], record["method"], record["path"], record["status"]) for record in requests] == [
        ("127.0.0.1", "POST", "/api/datasets", 201)
    ]
