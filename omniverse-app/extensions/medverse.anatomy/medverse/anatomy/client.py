import asyncio
import json
import urllib.error
import urllib.request
from typing import Callable


class BackendError(Exception):
    pass


class BackendClient:
    """JSON client for the MedVerse XR FastAPI backend (no sign-in: it answers this machine).
    Requests run off the UI thread."""

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    async def get(self, path: str, timeout: float = 30):
        return await asyncio.to_thread(self._request, "GET", path, None, timeout)

    async def get_bytes(self, path: str) -> bytes:
        """Raw response body, such as a PNG image."""
        return await asyncio.to_thread(self._request, "GET", path, None, 30, True)

    async def post(self, path: str, payload: dict | None = None):
        return await asyncio.to_thread(self._request, "POST", path, payload)

    async def post_bytes(self, path: str, data: bytes | Callable[[], bytes], content_type: str):
        """Send a raw body, such as an image; `data` may be a function that makes it, which then
        runs off the UI thread as well, in the same trip."""

        def send():
            return self._request("POST", path, data() if callable(data) else data, 30, False, content_type)

        return await asyncio.to_thread(send)

    def _request(
        self,
        method: str,
        path: str,
        payload: dict | bytes | None,
        timeout: float = 30,
        raw: bool = False,
        content_type: str = "application/json",
    ):
        data = payload if isinstance(payload, bytes) else json.dumps(payload).encode() if payload is not None else None
        headers = {"Content-Type": content_type}
        request = urllib.request.Request(self.base_url + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                body = response.read()
                return body if raw else json.loads(body or b"null")
        except urllib.error.HTTPError as exc:
            try:
                detail = json.loads(exc.read()).get("detail", exc.reason)
            except ValueError:
                detail = exc.reason
            raise BackendError(f"{exc.code}: {detail}") from exc
        except OSError as exc:
            raise BackendError(f"Cannot reach the backend at {self.base_url}") from exc
