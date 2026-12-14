"""The live link between the Heart Explorer page and the Omniverse app (backend/main.py, /api/live)."""

import asyncio
import io
import threading
import time

import pytest
from PIL import Image

from backend import main


class _Upload:
    """The request of a frame upload: only its body is read."""

    def __init__(self, data: bytes):
        self.data = data

    async def body(self) -> bytes:
        return self.data


@pytest.fixture(autouse=True)
def fresh_link(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "_live", {**main._live, "state": None, "seq": 0, "frame": None, "frame_seq": 0})
    monkeypatch.setattr(main, "_film", {**main._film, "id": 0, "status": "none", "done": 0, "of": 0, "encoder": None})
    monkeypatch.setattr(main, "FILM_DIR", tmp_path / "films")


def _frame(state: int, number: int = 1, passes: int = 1, after: int = -1) -> dict:
    upload = _Upload(b"\xff\xd8\xff\xe0 a jpeg")
    return asyncio.run(
        main.post_live_frame(upload, state=state, render_ms=50.0, pass_=number, passes=passes, after=after, note="")
    )


def test_the_app_gets_only_views_newer_than_its_own():
    seq = main.post_live_state({"mode": "live"})["seq"]
    assert main.get_live_state(after=seq).status_code == 204
    assert main.get_live_state(after=seq - 1) == {"mode": "live", "seq": seq}


def test_after_a_restart_of_the_backend_the_app_takes_the_page_view_again():
    seq = main.post_live_state({"mode": "live"})["seq"]
    assert main.get_live_state(after=seq + 1000) == {"mode": "live", "seq": seq}  # the app's from before the restart
    assert _frame(seq, after=seq + 1000)["state"] == {"mode": "live", "seq": seq}


def test_opening_the_view_drops_the_frame_of_an_earlier_one():
    seq = main.post_live_state({"mode": "live"})["seq"]
    _frame(seq)
    main.post_live_state({"mode": "cinematic"})  # still open: the frame stays until the next arrives
    assert main.get_live_status()["frame"] == 1
    main.post_live_state({"mode": "off"})
    main.post_live_state({"mode": "live"})
    assert main.get_live_status()["frame"] == 0
    with pytest.raises(main.HTTPException):
        asyncio.run(main.get_live_frame())


def test_a_path_traced_still_arrives_in_passes():
    seq = main.post_live_state({"mode": "cinematic"})["seq"]
    for number in (1, 2, 3):
        _frame(seq, number, passes=3)
        status = main.get_live_status()
        assert (status["frame"], status["pass"], status["passes"]) == (number, number, 3)
    assert asyncio.run(main.get_live_frame()).headers["X-Frame"] == "3"


def test_a_frame_sent_brings_back_a_newer_view():
    seq = main.post_live_state({"mode": "live"})["seq"]
    assert _frame(seq, after=seq)["state"] is None
    newer = main.post_live_state({"mode": "live", "light": 30})["seq"]
    assert _frame(seq, after=seq)["state"] == {"mode": "live", "light": 30, "seq": newer}
    assert "state" not in _frame(seq)  # without `after`, only the frame
    assert main.get_live_status()["omniverse"]


def _film_frame(seq: int, film: int, index: int, of: int) -> dict:
    out = io.BytesIO()
    Image.new("RGB", (64, 48), (20 * index, 40, 60)).save(out, "JPEG")
    upload = _Upload(out.getvalue())
    return asyncio.run(
        main.post_live_frame(
            upload, state=seq, render_ms=50.0, pass_=1, passes=1, after=seq, note="", film=film, index=index, of=of
        )
    )


def _film_status(until: str) -> dict:
    deadline = time.time() + 20
    while (film := main.get_live_status()["film"])["status"] != until and time.time() < deadline:
        time.sleep(0.05)
    return film


def test_a_film_is_made_from_its_frames_as_they_arrive():
    seq = main.post_live_state({"mode": "cinematic", "film": 7})["seq"]
    assert all(_film_frame(seq, 7, index, 3)["filming"] for index in range(3))
    assert _film_status("ready") | {"elapsed": 0} == {"id": 7, "status": "ready", "done": 3, "of": 3, "elapsed": 0}
    video = main.get_live_film()
    assert video.media_type == "video/mp4"
    assert open(video.path, "rb").read(12)[4:8] == b"ftyp"
    assert main.get_live_status()["frame"] == 3  # each frame was shown on the page as it came


def test_the_page_stopping_a_film_stops_it():
    seq = main.post_live_state({"mode": "live", "film": 8})["seq"]
    assert _film_frame(seq, 8, 0, 3)["filming"]
    main.post_live_state({"mode": "live", "film": 0})
    assert main.get_live_status()["film"]["status"] == "stopped"
    assert not _film_frame(seq, 8, 1, 3)["filming"]
    with pytest.raises(main.HTTPException):
        main.get_live_film()


def test_a_film_the_page_no_longer_wants_is_not_begun():
    seq = main.post_live_state({"mode": "live"})["seq"]
    assert not _film_frame(seq, 9, 0, 3)["filming"]
    assert main.get_live_status()["film"]["status"] == "none"


def test_a_waiting_app_gets_the_page_view_the_moment_it_is_sent():
    seq = main.post_live_state({"mode": "live"})["seq"]
    threading.Timer(0.2, main.post_live_state, args=({"mode": "live", "light": 45},)).start()
    started = time.monotonic()
    view = main.get_live_state(after=seq, wait=2)
    assert view["light"] == 45 and 0.15 < time.monotonic() - started < 1
    started = time.monotonic()
    assert main.get_live_state(after=view["seq"], wait=0.2).status_code == 204  # none came
    assert time.monotonic() - started >= 0.2


def test_a_waiting_page_gets_the_next_frame_the_moment_it_arrives():
    seq = main.post_live_state({"mode": "live"})["seq"]

    async def page_and_app():
        waiting = asyncio.create_task(main.get_live_frame(after=0, wait=2))
        await asyncio.sleep(0.2)
        started = time.monotonic()
        await main.post_live_frame(_Upload(b"\xff\xd8 a jpeg"), state=seq, render_ms=40.0, pass_=1, passes=1, after=-1, note="")
        frame = await waiting
        return frame, time.monotonic() - started

    frame, delay = asyncio.run(page_and_app())
    assert (frame.headers["X-Frame"], frame.headers["X-State"], frame.body) == ("1", str(seq), b"\xff\xd8 a jpeg")
    assert delay < 0.1
    assert asyncio.run(main.get_live_frame(after=1, wait=0.1)).status_code == 204  # no newer one
