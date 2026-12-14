"""The live link with the Heart Explorer web page: the viewport follows what the page shows
(its camera, the moment of the beat, look, layers, selection, take-apart, cut, light and the blood cells
flowing through the heart), and RTX
frames of it, at the size the page shows them, go back through the backend (backend/main.py, /api/live).
Asked for a film, it renders a turn around the heart a frame at a time, which the backend makes into a video."""

import asyncio
import ctypes
import io
import math
import time
import urllib.parse

import carb.settings
import omni.kit.app
from omni.kit.viewport.utility import capture_viewport_to_buffer, get_active_viewport, next_viewport_frame_async
from PIL import Image

from .client import BackendClient, BackendError
from .scene import AnatomyScene

POLL_S = 0.1  # between looks at the page's view while not following it
WAIT_S = 1.0  # the longest the backend holds a look at the page's view, waiting for the next
FRAME_S = 1 / 30  # at least this long between frames while the heart beats
EARLY_S = 0.008  # a frame due sooner than this goes now: waiting for it would cost an app update
NEAR_S = 0.05  # a frame due sooner than this is waited for update by update: a wait at the backend overshoots
SETTLE_FRAMES = 2  # for a new scene, or a film's size, to reach the render
CAUGHT_UP_FRAMES = 3  # rendered for a frame that surely shows a change, after the frame of the change
SETTLED_FRAMES = 8  # for one more, cleaner frame once the view stops changing: real-time RTX refines a still view
SETTLED_AFTER_S = 0.2
PT_SPP = 4  # path-traced samples per pixel in each rendered frame: four times the light gathered in each frame
PASSES = (2, 8, 24)  # path-traced frames gathered before each picture of a cinematic still, sent as it refines
LARGEST_SIDE = 1920  # of the render, however large the page's panel
JPEG_QUALITY = 90
FRAME_TIMEOUT_S = 15  # longer means the viewport is not drawing: minimized, or still compiling shaders
BACKDROP = [0.006, 0.032, 0.037]  # the page's stage colour (#123236) in linear light
FILM_SECONDS = 6
FILM_FPS = 24  # as the backend makes the video
FILM_SIZE = (1280, 720)
FILM_RENDERS = {"live": 3, "cinematic": 6}  # frames rendered for each of a film's: real-time RTX settles, path tracing gathers light
FILM_JPEG_QUALITY = 95  # encoded again, as video
GROUPS = {"Heart": "Heart", "Vessels": "Vessels", "Lungs": "Lungs", "Bones": "Skeleton", "Airway": "Airway"}


class LiveLink:
    """Follows the page's view, applies what changed, and sends back frames, once started."""

    def __init__(self, client: BackendClient, anatomy: AnatomyScene, slices, load_dataset, on_status):
        self.client = client
        self.anatomy = anatomy
        self.slices = slices
        self._load_dataset = load_dataset  # async (dataset_id) -> None
        self._on_status = on_status  # (text) -> None
        self.following = True
        self.seq = 0
        self.frames = 0
        self._applied: dict = {}
        self._scene = 0  # the anatomy scene (AnatomyScene.opened) the page's view was applied to
        self._dirty = False
        self._last_frame = 0.0
        self._settle_at: float | None = None  # when to send a cleaner frame of a view that stopped changing
        self._prior = 0  # the page's view before the latest, which a frame captured straight after a change shows
        self._behind = False  # the latest frame may show a view before the latest
        self._note = ""  # the status, also shown on the page
        self._saved: dict | None = None  # editor settings put back when the page stops showing frames
        self._ahead: asyncio.Future | None = None  # the beating heart's next picture, already on its way
        self._reply: tuple | None = None  # (the page's newer view or None), brought back by the last frame sent
        self._filmed = 0  # the last film the page asked for
        self._task: asyncio.Task | None = None

    def start(self):
        """Begin following, once the app's layout and first scene are in place: the page's view may
        open a scene and resize the viewport straight away."""
        if self._task is None:
            self._task = asyncio.ensure_future(self._run())

    def destroy(self):
        if self._task:
            self._task.cancel()
        self._present(False)

    def _status(self, text: str):
        self._note = text
        self._on_status(text)

    async def _run(self):
        waiting = "Waiting for the Heart Explorer page: turn on Omniverse RTX there."
        self._status(waiting)
        offline = False
        app = omni.kit.app.get_app()
        while True:
            try:
                update = app.get_update_number()
                await self._step()
                if app.get_update_number() == update:  # the step never waited: let the app go on
                    await asyncio.sleep(0)
                if offline:
                    offline = False
                    self._status(waiting)
            except asyncio.CancelledError:
                raise
            except BackendError as exc:
                offline = True
                self._status(f"Live link waiting for the backend: {exc}")
                await asyncio.sleep(2)
            except Exception as exc:  # keep following whatever one view could not show
                self._status(f"Live link: {exc}")
                await asyncio.sleep(1)

    async def _step(self):
        """Follows the page one step: takes its next view, if any, and sends the frame that is due.
        The backend holds the look at the page's view until the next comes, or a frame is due."""
        due = self._beat_due()
        if self._reply:  # the frame just sent asked already
            (state,), self._reply = self._reply, None
        elif self._saved is not None and (self._behind or (due is not None and due <= EARLY_S)):
            state = None  # the frame sent now asks
        elif self._saved is not None and due is not None and due < NEAR_S:
            await omni.kit.app.get_app().next_update_async()
            state = None  # the frame sent once due asks
        else:
            wait = WAIT_S if due is None else due
            if self._settle_at is not None:
                wait = min(wait, max(0.0, self._settle_at - time.monotonic()))
            state = await self.client.get(
                f"/api/live/state?after={self.seq}&note={self._quoted_note()}&wait={wait:.3f}", timeout=wait + 5
            )
        if not self.following:
            self._present(False)
            await asyncio.sleep(POLL_S)
            return
        if state:
            if state.get("mode", "off") == "off":
                self._applied = state  # the page closed its RTX view: no more frames
            else:
                self._present(True)
                await self._apply(state)  # if this fails (the stage busy opening), the view comes again
                self._dirty = True
            self._prior, self.seq = self.seq, state["seq"]
        current = self._applied
        if not current or current.get("mode", "off") == "off":
            self._present(False)
            self._settle_at, self._behind = None, False
            return
        self._present(True)
        if self.anatomy.opened != self._scene and self.anatomy.loaded:  # opened from the window meanwhile
            await self._apply(current)
            self._dirty = True
        if current.get("size") and self._resize(current["size"]):  # opening a stage can reset the viewport
            self._dirty = True
        film = current.get("film")
        if film and film != self._filmed:
            self._filmed = film
            await self._film(current)
            return
        cinematic = current.get("mode") == "cinematic"
        due = self._beat_due()
        if self._dirty:
            await self._send_frame(cinematic)
        elif self._behind:
            await self._send_frame(False, CAUGHT_UP_FRAMES)  # the view, once it stops changing
        elif due is not None and due <= EARLY_S:
            await self._send_frame(False)  # the beat moved on
        elif self._settle_at is not None and time.monotonic() >= self._settle_at:
            self._settle_at = None
            await self._send_frame(False, SETTLED_FRAMES)
            return
        else:
            return
        # A still view comes once more, cleaner; the beating heart's next frames refine it anyway.
        still = not (cinematic or due is not None)
        self._settle_at = time.monotonic() + SETTLED_AFTER_S if still else None

    def _beat_due(self) -> float | None:
        """Seconds until the beating heart's next frame is due (0 or less: now); None unless the
        page's live view shows it beating."""
        current = self._applied
        if self._saved is None or not _beats_itself(current):
            return None
        return FRAME_S - (time.monotonic() - self._last_frame)

    async def _apply(self, state: dict):
        anatomy = self.anatomy
        if state.get("dataset") and state["dataset"] != anatomy.dataset_id:
            self._status("Opening the page's patient...")
            await self._load_dataset(state["dataset"])
        previous = self._applied
        if anatomy.opened != self._scene:  # a new scene: apply everything
            previous = {}
            self._scene = anatomy.opened
            if self._saved is not None:
                self._dress()

        def changed(key: str) -> bool:
            return key not in previous or state.get(key) != previous.get(key)

        if not anatomy.loaded:
            return
        if changed("look"):
            anatomy.set_look(state.get("look", "real"))
        if changed("layers"):
            shown = set(state.get("layers", GROUPS))
            for layer, group in GROUPS.items():
                anatomy.set_group_visible(group, layer in shown)
        if changed("selected"):
            selected = state.get("selected")
            anatomy.highlight(selected if selected in anatomy.structures else None)
        if changed("explode"):
            anatomy.set_explode(float(state.get("explode", 0.0)))
        if changed("mode"):
            anatomy.set_cinematic(state["mode"] == "cinematic")
        if changed("light"):
            anatomy.set_light(float(state.get("light", 0.0)))
        if changed("size") and state.get("size"):
            self._resize(state["size"])
        if changed("press"):
            anatomy.set_press(float(state.get("press") or 0.0))
        if changed("breath"):
            anatomy.set_breath(float(state.get("breath") or 0.0))
        if changed("coronary"):
            anatomy.set_coronary(state.get("coronary"))
        if changed("instruments"):
            anatomy.set_instruments(state.get("instruments"))
        if changed("shown") or changed("look"):
            anatomy.fade_others(state.get("shown"))
        if changed("cells") or changed("look"):
            anatomy.set_cells(state.get("cells"))
        if changed("squeeze") or changed("rest") or changed("infarct"):
            anatomy.set_squeeze(state.get("squeeze") or {}, float(state.get("rest") or 0), state.get("infarct"))
        self._show(state)
        self._applied = state

    def _show(self, state: dict):
        """The page's camera and moment of the beat."""
        camera = state.get("camera")
        if camera:
            self.anatomy.set_view(camera["eye"], camera["target"], camera["fov"], float(state.get("cut", 0.0)), camera.get("radius", 120.0))
        if state.get("mode") == "cinematic":  # the lens, focused where the page clicked
            self.anatomy.set_focus(state.get("focus"))
        # A cinematic still holds its moment; the live view beats along with the page, on its own
        # timeline unless the page drives the beat (a heart condition's).
        self.anatomy.set_beat(_beats_itself(state), float(state.get("moment") or 0.0), float(state.get("bpm", 60.0)))

    def _quoted_note(self) -> str:
        return urllib.parse.quote(self._note[:200])

    def _present(self, on: bool):
        """While the page shows the frames, the viewport is a stage (see _dress); the editor gets its
        own settings back afterwards."""
        if on == (self._saved is not None):
            return
        settings = carb.settings.get_settings()
        if on:
            self._saved = {key: settings.get(key) for key in self._stage_settings()}
            self._saved["slices"] = self.slices.show_in_3d
            self._dress()
            return
        saved, self._saved = self._saved, None
        shown = saved.pop("slices")
        fill_frame, resolution = saved.pop("viewport", (True, None))
        viewport = get_active_viewport()
        if viewport and resolution:
            viewport.resolution = resolution
            viewport.fill_frame = fill_frame
        for key, value in saved.items():
            if value is None:
                settings.destroy_item(key)
            else:
                settings.set(key, value)
        self.slices.show_in_3d = shown
        self.anatomy.set_backdrop(True)

    def _dress(self):
        """No editor grid, axes, or camera and light icons, no CT plane through the anatomy, and the
        page's backdrop instead of the dome light's sky. Again for each new scene: opening a stage resets the render settings."""
        settings = carb.settings.get_settings()
        for key, value in self._stage_settings().items():
            settings.set(key, value)
        self.slices.show_in_3d = False
        self.anatomy.set_backdrop(False)

    def _resize(self, size) -> bool:
        """Renders at the size the page shows the frames, so they are as sharp as its screen;
        whether the viewport had to change."""
        viewport = get_active_viewport()
        if not viewport or self._saved is None:
            return False
        width, height = (max(1.0, float(side)) for side in size)
        scale = min(1.0, LARGEST_SIDE / max(width, height))
        wanted = (max(64, round(width * scale)), max(64, round(height * scale)))
        if not viewport.fill_frame and tuple(round(side) for side in viewport.resolution) == wanted:
            return False
        self._saved.setdefault("viewport", (viewport.fill_frame, viewport.full_resolution))
        viewport.fill_frame = False
        viewport.resolution = wanted
        return True

    @staticmethod
    def _stage_settings() -> dict:
        settings = {
            "/rtx/background/source/type": 2,  # a colour
            "/rtx/background/source/color": BACKDROP,
            "/rtx/pathtracing/spp": PT_SPP,
        }
        viewport = get_active_viewport()
        if viewport:
            for shown in ("guide/grid", "guide/axis", "scene/cameras", "scene/lights"):
                settings[f"/persistent/app/viewport/{viewport.id}/{shown}/visible"] = False
        return settings

    async def _send_frame(self, cinematic: bool, settle: int = 1):
        """A real-time frame after `settle` rendered frames, or a path-traced still sent once per pass
        as it gathers light. A capture takes the next frame to finish, and the next two to finish
        began before any change just made: a live frame of a change is captured straight away all
        the same, so frames keep pace with a drag, and is labelled with the view before; a frame
        that surely shows the change (CAUGHT_UP_FRAMES) follows once the view stops changing."""
        viewport = get_active_viewport()
        if not viewport:
            self._behind = False
            return
        changed, self._dirty = self._dirty, False
        started = time.monotonic()
        passes = PASSES if cinematic else (settle,)
        # In the live view the next picture is asked for as this one is sent, so it has a whole
        # frame's time to come back; it shows a view from before any change since, as a frame of a
        # change does anyway.
        ahead, self._ahead = self._ahead, None
        live = not cinematic and settle == 1
        shows = self._prior if live and changed else self.seq  # the page's view the frame shows

        async def render_and_capture(frames: int) -> tuple[bytes, int, int]:
            if live and ahead is not None:
                pixels = await ahead
            else:
                if frames > 1:  # the capture itself takes the next frame
                    await next_viewport_frame_async(viewport, frames - 1)
                pixels = await _capture(viewport)
            if live:
                self._ahead = _capture(viewport)
            return pixels

        gathered = 0
        for number, frames in enumerate(passes, start=1):
            try:
                pixels = await asyncio.wait_for(render_and_capture(frames - gathered), FRAME_TIMEOUT_S)
            except asyncio.TimeoutError:
                self._last_frame = time.monotonic()
                self._dirty = True  # try again on the next turn
                self._status("The RTX viewport is not drawing yet: it may still be preparing its shaders.")
                return
            gathered = frames
            render_ms = (time.monotonic() - started) * 1000
            query = (
                f"state={shows}&render_ms={render_ms:.0f}&pass={number}&passes={len(passes)}"
                f"&after={self.seq}&note={self._quoted_note()}"  # and poll for the page's view meanwhile
            )
            # Encoded and sent off the app's main thread, in one trip.
            def encode(pixels=pixels) -> bytes:
                return _jpeg(*pixels)

            reply = await self.client.post_bytes(f"/api/live/frame?{query}", encode, "image/jpeg")
            self._reply = (reply["state"],) if "state" in reply else None
        self._behind = live and changed
        self._last_frame = started  # frames start FRAME_S apart, however long each takes
        self.frames += 1
        width, height = viewport.full_resolution
        kind = "Cinematic path-traced still" if cinematic else "Following the Heart Explorer page"
        self._status(f"{kind}: {self.frames} RTX frames sent, {width:.0f} x {height:.0f}, last in {render_ms:.0f} ms.")

    async def _film(self, state: dict):
        """One turn around the heart as it beats, from the page's view, rendered a frame at a time at
        a film's size: real-time RTX, or path traced with depth of field when the page shows
        Cinematic. Each frame is shown on the page as it comes; the backend makes them into a video."""
        viewport = get_active_viewport()
        camera = state.get("camera")
        anatomy = self.anatomy
        if not (viewport and camera and anatomy.loaded):
            return
        film = state["film"]
        cinematic = state.get("mode") == "cinematic"
        renders = FILM_RENDERS["cinematic" if cinematic else "live"]
        count = FILM_SECONDS * FILM_FPS
        target = [float(value) for value in camera["target"]]
        offset = [float(eye) - aim for eye, aim in zip(camera["eye"], target)]
        phases = (anatomy.summary or {}).get("phases", 1)
        bpm = float(state.get("bpm", 60.0))
        beating = bool(state.get("playing")) and phases > 1
        moment = float(state.get("moment") or 0.0)
        kind = "path-traced" if cinematic else "real-time RTX"
        width, height = FILM_SIZE
        self._ahead = None
        self._resize(FILM_SIZE)
        started = time.monotonic()
        newest = None
        sent = 0
        upload: asyncio.Future | None = None  # the frame before, sent while this one renders

        async def uploaded() -> bool:
            """Waits for the frame before to arrive; whether the page still wants the film."""
            nonlocal newest, sent, upload
            reply, upload = await upload, None
            newest = reply.get("state") or newest
            if not reply.get("filming"):  # the page stopped the film, or closed the view
                return False
            sent += 1
            self._status(f"Filming for the page, {kind}: frame {sent} of {count}, {width} x {height}.")
            return True

        try:
            for index in range(count):
                turn = 2 * math.pi * index / count  # about the scene's up axis
                x, y, z = offset
                eye = (target[0] + x * math.cos(turn) - y * math.sin(turn), target[1] + x * math.sin(turn) + y * math.cos(turn), target[2] + z)
                anatomy.set_view(eye, target, camera["fov"], float(state.get("cut", 0.0)), camera.get("radius", 120.0))
                at = (moment + phases * bpm / 60 * index / FILM_FPS) % phases if beating else moment
                anatomy.set_beat(False, at, bpm)
                frame_started = time.monotonic()
                # The first frame also waits for the viewport to take the film's size.
                pixels = await asyncio.wait_for(_film_picture(viewport, renders + (SETTLE_FRAMES if index == 0 else 0)), FRAME_TIMEOUT_S)
                render_ms = (time.monotonic() - frame_started) * 1000
                query = (
                    f"state={self.seq}&render_ms={render_ms:.0f}&pass=1&passes=1&after={self.seq}&note={self._quoted_note()}"
                    f"&film={film}&index={index}&of={count}"
                )

                def encode(pixels=pixels) -> bytes:
                    return _jpeg(*pixels, quality=FILM_JPEG_QUALITY)

                if upload and not await uploaded():
                    break
                upload = asyncio.ensure_future(self.client.post_bytes(f"/api/live/frame?{query}", encode, "image/jpeg"))
            if upload:
                await uploaded()
        finally:
            if upload:
                upload.cancel()
            self._reply = (newest,) if newest else None
            if self._applied.get("size"):
                self._resize(self._applied["size"])
            self._show(self._applied)  # back to what the page shows
            self._dirty = True
        seconds = time.monotonic() - started
        if sent == count:
            self._status(f"Film of {count} {kind} frames ({FILM_SECONDS} s, {width} x {height}) rendered in {seconds:.0f} s.")
        else:
            self._status(f"The page stopped the film after {sent} of {count} frames.")


def _beats_itself(state: dict) -> bool:
    """Whether the app plays the beat on its own timeline: in the live view of a beating heart, unless
    the page drives the moment, frame by frame, for a beat other than the scan's own."""
    return bool(state.get("playing")) and state.get("mode") == "live" and not state.get("driven")


def _capture(viewport) -> asyncio.Future:
    """The viewport's next picture as (RGBA pixels, width, height). The pixels arrive by callback once
    read back from the GPU, maybe on the renderer's thread."""
    loop = asyncio.get_running_loop()
    delivered = loop.create_future()

    def keep(*picture):
        pixels = _copy(*picture)  # the buffer lasts only as long as this call
        loop.call_soon_threadsafe(lambda: delivered.done() or delivered.set_result(pixels))

    capture_viewport_to_buffer(viewport, keep)
    return delivered


def _copy(buffer, size: int, width: int, height: int, _format) -> tuple[bytes, int, int]:
    """The captured RGBA pixels, copied while the capture's buffer is still there."""
    get_pointer = ctypes.pythonapi.PyCapsule_GetPointer
    get_pointer.restype = ctypes.POINTER(ctypes.c_byte * size)
    get_pointer.argtypes = [ctypes.py_object, ctypes.c_char_p]
    return bytes(get_pointer(buffer, None).contents), width, height


async def _film_picture(viewport, renders: int) -> tuple[bytes, int, int]:
    """A film's frame once `renders` frames have been rendered of it, at the film's size: the
    viewport takes a frame or two to change size."""
    if renders > 1:  # the capture itself takes the next frame
        await next_viewport_frame_async(viewport, renders - 1)
    for _ in range(10):
        pixels = await _capture(viewport)
        if pixels[1:] == FILM_SIZE:
            return pixels
    raise RuntimeError(f"The viewport renders at {pixels[1]} x {pixels[2]}, not at the film's size")


def _jpeg(pixels: bytes, width: int, height: int, quality: int = JPEG_QUALITY) -> bytes:
    image = Image.frombuffer("RGBA", (width, height), pixels, "raw", "RGBA", 0, 1).convert("RGB")
    out = io.BytesIO()
    image.save(out, "JPEG", quality=quality)
    return out.getvalue()
