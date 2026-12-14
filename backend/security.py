"""Request protection for the MedVerse XR API, as one ASGI middleware.

The API has no sign-in, so it answers this machine only: requests from any other address are
refused, and the server will not start on a public address (backend/main.py). Reach it from
elsewhere through an SSH tunnel or VS Code port forwarding.

Every request also gets an ID, security headers and a body size limit, and all but the live
link's and the health check's are written to the audit log.
"""

from logging.handlers import RotatingFileHandler
from pathlib import Path
import ipaddress
import json
import logging
import os
import secrets
import time
import uuid

from starlette.datastructures import Headers, MutableHeaders

SMALL_BODY = 1024**2  # for JSON requests
LIVE_FRAME_BODY = 20 * 1024**2
QUIET_PREFIXES = ("/api/live/", "/api/health")  # too frequent for the audit log, and no patient records
CSP = (
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' data: blob: https://cdn.jsdelivr.net; "
    "worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
)
SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"no-referrer"),
    (b"x-frame-options", b"DENY"),
    (b"cross-origin-opener-policy", b"same-origin"),
    (b"permissions-policy", b"camera=(), microphone=(), geolocation=(), payment=(), usb=()"),
]
NO_CSP_PREFIXES = ("/docs", "/redoc", "/openapi.json")  # FastAPI's API pages load their own scripts
NOT_LOCAL = "This MedVerse XR server answers only its own machine: reach it through an SSH tunnel or port forwarding."

logger = logging.getLogger("medverse.security")


def is_loopback(host: str | None) -> bool:
    try:
        return ipaddress.ip_address(host or "").is_loopback
    except ValueError:
        return False


def _write_private(path: Path, text: str) -> None:
    """Replace a file readable by its owner only."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as out:
        out.write(text)
    os.replace(temporary, path)


def load_secret(path: Path) -> bytes:
    """This installation's secret (de-identification hashes with it): MEDVERSE_SECRET, or one made
    once and kept beside the data."""
    if os.environ.get("MEDVERSE_SECRET"):
        return os.environ["MEDVERSE_SECRET"].encode()
    if not path.exists():
        _write_private(path, secrets.token_hex(32))
    return path.read_text().strip().encode()


def body_limit(method: str, path: str, max_upload: int) -> int:
    if method == "POST" and path.endswith("/files"):
        return max_upload + 1024**2  # with the multipart framing
    if path == "/api/live/frame":
        return LIVE_FRAME_BODY
    return SMALL_BODY


class AuditLog:
    """What was done, from where, one JSON object a line, in rotating files."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._logger = logging.getLogger(f"medverse.audit.{path}")
        self._logger.propagate = False
        self._logger.setLevel(logging.INFO)
        if not self._logger.handlers:
            handler = RotatingFileHandler(path, maxBytes=20 * 1024**2, backupCount=10, encoding="utf-8")
            handler.setFormatter(logging.Formatter("%(message)s"))
            self._logger.addHandler(handler)

    def record(self, **fields) -> None:
        self._logger.info(json.dumps({"time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **fields}))


class _TooLarge(Exception):
    pass


class SecurityMiddleware:
    def __init__(self, app, *, audit: AuditLog, max_upload: int):
        self.app = app
        self.audit = audit
        self.max_upload = max_upload

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request_id = uuid.uuid4().hex[:16]
        started = time.perf_counter()
        method, path = scope["method"], scope["path"]
        client = (scope.get("client") or ("", 0))[0]
        headers = Headers(scope=scope)
        https = scope.get("scheme") == "https"
        response: dict = {"status": 0, "started": False}

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                response.update(status=message["status"], started=True)
                out = MutableHeaders(scope=message)
                for name, value in SECURITY_HEADERS:
                    out.raw.append((name, value))
                if not path.startswith(NO_CSP_PREFIXES):
                    out["content-security-policy"] = CSP
                if https:
                    out["strict-transport-security"] = "max-age=31536000"
                out["x-request-id"] = request_id
            await send(message)

        limit = body_limit(method, path, self.max_upload)
        refuse = None
        if not is_loopback(client):
            refuse = (403, NOT_LOCAL)
        elif int(headers.get("content-length") or 0) > limit:
            refuse = (413, "The request is too large")
        try:
            if refuse:
                await self._refuse(send_with_headers, *refuse)
            else:
                scope.setdefault("state", {})
                scope["state"]["request_id"] = request_id
                received = 0

                async def counted():
                    nonlocal received
                    message = await receive()
                    received += len(message.get("body", b""))
                    if received > limit:
                        raise _TooLarge
                    return message

                await self.app(scope, counted, send_with_headers)
        except _TooLarge:
            if not response["started"]:
                await self._refuse(send_with_headers, 413, "The request is too large")
        except Exception:
            logger.exception("Request %s failed: %s %s", request_id, method, path)
            if not response["started"]:
                await self._refuse(send_with_headers, 500, f"Internal error (request {request_id})")
        finally:
            if not path.startswith(QUIET_PREFIXES):
                self.audit.record(
                    request_id=request_id,
                    client=client,
                    method=method,
                    path=path,
                    query=scope.get("query_string", b"").decode("latin-1"),
                    status=response["status"],
                    ms=round((time.perf_counter() - started) * 1000, 1),
                )

    @staticmethod
    async def _refuse(send, status: int, reason: str):
        body = json.dumps({"detail": reason}).encode()
        await send({
            "type": "http.response.start",
            "status": status,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        })
        await send({"type": "http.response.body", "body": body})
