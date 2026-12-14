import asyncio

import omni.kit.app
import omni.ui as ui
import omni.usd
from carb.eventdispatcher import get_eventdispatcher
from omni.kit.viewport.utility import get_active_viewport
from omni.kit.viewport.utility.camera_state import ViewportCameraState
from pxr import Gf

from .client import BackendClient, BackendError
from .live import LiveLink
from .scene import PERSPECTIVE_CAMERA, AnatomyScene
from .slices import VIEWS, CTSlices

MUTED = ui.color(0.62, 0.62, 0.62)
GOOD = ui.color(0.42, 0.82, 0.52)
BAD = ui.color(0.95, 0.45, 0.40)
SELECTED = ui.color(0.20, 0.40, 0.60)
PHASE_OPTIONS = (("all", "All cardiac phases (4D)"), ("first", "First phase only"))
VENTRICLES = {"left_ventricle": "Left ventricle", "right_ventricle": "Right ventricle"}
SLICE_HEIGHT = 250
EDGE = {"color": ui.color(0.88, 0.69, 0.18)}  # orientation letters on the slice image


class PercentModel(ui.AbstractValueModel):
    """Progress value in 0..1, shown as a percentage."""

    def __init__(self):
        super().__init__()
        self._value = 0.0

    def get_value_as_float(self) -> float:
        return self._value

    def get_value_as_string(self) -> str:
        return f"{self._value * 100:.0f}%"

    def set_value(self, value):
        value = float(value)
        if value != self._value:
            self._value = value
            self._value_changed()


class MedVerseWindow(ui.Window):
    """Dataset browser, AI segmentation controls and segmentation results for MedVerse XR."""

    def __init__(self, title: str, backend_url: str):
        super().__init__(title, width=430, height=820)
        self.anatomy = AnatomyScene()
        self.slices = CTSlices(self.anatomy, on_change=self._rebuild_slices)
        self._client = BackendClient(backend_url)
        self._url_model = ui.SimpleStringModel(backend_url)
        self._progress_model = PercentModel()
        self._phase_model = ui.SimpleIntModel(0)
        self._phase_model.add_value_changed_fn(self._on_phase_changed)
        self._status = ("Connecting...", MUTED)
        self._message = ("", MUTED)
        self._message_label = None
        self._samples: list[dict] = []
        self._datasets: list[dict] = []
        self._dataset_id: str | None = None
        self._selected: str | None = None
        self._busy = False
        self._sample_combo = self._file_combo = self._phase_combo = None
        self._slices_frame = self._slice_label = None
        self._collapsed: dict[str, bool] = {}  # section title -> collapsed, kept across rebuilds
        self._live_label = None
        self._live_text = ""
        self._turntable = None  # the camera's orbit task, while on
        self._explode_model = ui.SimpleFloatModel(0.0)
        self._explode_model.add_value_changed_fn(lambda model: self.anatomy.loaded and self.anatomy.set_explode(model.as_float))
        self._cut_model = ui.SimpleFloatModel(0.0)
        self._cut_model.add_value_changed_fn(lambda model: self._on_cut(model.as_float))
        self.live = LiveLink(self._client, self.anatomy, self.slices, self._load_for_page, self._on_live_status)

        context = omni.usd.get_context()
        self._selection_sub = get_eventdispatcher().observe_event(
            observer_name="medverse.anatomy selection",
            event_name=context.stage_event_name(omni.usd.StageEventType.SELECTION_CHANGED),
            on_event=lambda _event: self._on_selection_changed(),
        )
        self.frame.set_build_fn(self._build)
        self._spawn(self.refresh())

    def destroy(self):
        self._selection_sub = None
        self.live.destroy()
        if self._turntable:
            self._turntable.cancel()
        self.slices.destroy()
        super().destroy()

    # Public actions, also used by scripts and tests.

    def open_latest_scene(self) -> asyncio.Future:
        """Open the newest segmented dataset's scene, as the web viewer does when it loads."""

        async def run():
            await self.refresh()
            dataset = self._dataset()
            if dataset and dataset.get("scene"):
                await self.load_scene(dataset["id"])

        return self._spawn(run())

    async def refresh(self):
        self._client = BackendClient(self._url_model.as_string)
        self.live.client = self._client
        try:
            gpus, samples, datasets = await asyncio.gather(
                self._client.get("/api/gpus"),
                self._client.get("/api/samples"),
                self._client.get("/api/datasets"),
            )
        except BackendError as exc:
            self._status = (str(exc), BAD)
        else:
            gpu = gpus["gpus"][0] if gpus["gpus"] else None
            gpu_text = (
                f"{gpu['name']}, {gpu['memory_used_mib'] / 1024:.1f} of {gpu['memory_total_mib'] / 1024:.0f} GB in use"
                if gpu
                else "no GPU"
            )
            self._status = (f"Connected: {gpu_text}, PyTorch {gpus['torch']}", GOOD)
            self._samples, self._datasets = samples, datasets
            if self._dataset() is None:
                ready = [dataset for dataset in datasets if dataset.get("scene")]
                self._dataset_id = (ready or datasets)[-1]["id"] if datasets else None
            self._sync_slices()
        self.frame.rebuild()

    async def load_scene(self, dataset_id: str):
        self._set_message("Loading 3D scene...")
        summary = await self._client.get(f"/api/datasets/{dataset_id}/scene")
        await self.anatomy.open(summary, dataset_id)
        self._dataset_id = dataset_id
        self._selected = None
        self._phase_model.set_value(0)
        self._set_message(f"Loaded {len(summary['structures'])} structures from {summary['source_file']}", GOOD)
        self._sync_slices(force=True)  # the new segmentation brings labels for the slices
        self.frame.rebuild()

    def select(self, key: str | None):
        self.anatomy.select(key)

    def focus(self, key: str | None):
        self.anatomy.focus(key)
        if key:
            self.anatomy.select(key)
            self.slices.move_to(self.anatomy.center_of(key))
            self._rebuild_slices()

    # Layout

    def _build(self):
        with ui.ScrollingFrame(horizontal_scrollbar_policy=ui.ScrollBarPolicy.SCROLLBAR_ALWAYS_OFF):
            with ui.HStack():
                with ui.VStack(spacing=8, height=0):
                    with self._section("Backend"):
                        self._build_backend()
                    with self._section("Omniverse RTX"):
                        self._build_rtx()
                    with self._section("Dataset browser"):
                        self._build_datasets()
                    with self._section("Imaging and AI segmentation"):
                        self._build_imaging()
                    with self._section("CT slices"):
                        self._slices_frame = ui.Frame(height=0, build_fn=self._build_slices)
                    with self._section("Segmentation results"):
                        self._build_results()
                ui.Spacer(width=14)  # keeps content clear of the vertical scrollbar

    def _section(self, title: str) -> ui.CollapsableFrame:
        """A collapsible section that stays open or closed when the panel rebuilds."""
        return ui.CollapsableFrame(
            title,
            height=0,
            collapsed=self._collapsed.get(title, False),
            collapsed_changed_fn=lambda collapsed: self._collapsed.__setitem__(title, collapsed),
        )

    def _build_backend(self):
        with ui.VStack(spacing=4, height=0):
            with ui.HStack(height=22, spacing=4):
                ui.StringField(self._url_model)
                ui.Button("Connect", width=80, clicked_fn=lambda: self._spawn(self.refresh()))
            text, color = self._status
            ui.Label(text, word_wrap=True, height=0, style={"color": color})

    def _build_rtx(self):
        with ui.VStack(spacing=4, height=0):
            ui.Label(
                "The heart in NVIDIA RTX: real-time ray tracing, or path tracing with depth of field. "
                "The Heart Explorer page's Omniverse RTX button makes this view follow the page and shows its frames there.",
                word_wrap=True,
                height=0,
                style={"color": MUTED},
            )
            self._live_label = ui.Label(self._live_text, word_wrap=True, height=0, style={"color": GOOD})
            with ui.HStack(height=22, spacing=6):
                follow = ui.SimpleBoolModel(self.live.following)
                follow.add_value_changed_fn(lambda model: setattr(self.live, "following", model.as_bool))
                ui.CheckBox(follow, width=18)
                ui.Label("Follow the web page", width=150)
                cinematic = ui.SimpleBoolModel(self.anatomy.is_photoreal())
                cinematic.add_value_changed_fn(lambda model: self.anatomy.set_cinematic(model.as_bool))
                ui.CheckBox(cinematic, width=18, tooltip="Path tracing, with a shallow depth of field")
                ui.Label("Cinematic RTX")
            with ui.HStack(height=22, spacing=6):
                turntable = ui.SimpleBoolModel(self._turntable is not None)
                turntable.add_value_changed_fn(lambda model: self._set_turntable(model.as_bool))
                ui.CheckBox(turntable, width=18, tooltip="The camera circles the heart")
                ui.Label("Turntable", width=150)
            with ui.HStack(height=22, spacing=6):
                ui.Label("Take apart", width=80)
                ui.FloatSlider(self._explode_model, min=0.0, max=1.0)
            with ui.HStack(height=22, spacing=6):
                ui.Label("Look inside", width=80)
                ui.FloatSlider(self._cut_model, min=0.0, max=1.0)

    def _build_datasets(self):
        with ui.VStack(spacing=4, height=0):
            if not self._datasets:
                ui.Label("No datasets yet. Import a public sample below.", word_wrap=True, height=0, style={"color": MUTED})
            for dataset in self._datasets:
                scene = dataset.get("scene")
                status = f"3D scene, {scene['phases']} phase(s)" if scene else "not segmented"
                ui.Button(
                    f"{dataset['name']}  |  {status}",
                    height=26,
                    clicked_fn=lambda dataset_id=dataset["id"]: self._select_dataset(dataset_id),
                    style={"background_color": SELECTED} if dataset["id"] == self._dataset_id else {},
                )
            with ui.HStack(height=22, spacing=4):
                names = [f"{sample['name']} ({sample['size_mb']} MB)" for sample in self._samples]
                self._sample_combo = ui.ComboBox(0, *(names or ["Connect to list public samples"]))
                ui.Button("Import", width=80, clicked_fn=self._on_import, enabled=bool(self._samples) and not self._busy)

    def _build_imaging(self):
        dataset = self._dataset()
        with ui.VStack(spacing=4, height=0):
            if dataset is None:
                ui.Label("Select or import a dataset.", height=0, style={"color": MUTED})
            else:
                ui.Label(dataset["name"], height=0)
                if dataset.get("description"):
                    ui.Label(dataset["description"], word_wrap=True, height=0, style={"color": MUTED})
                with ui.HStack(height=22, spacing=4):
                    ui.Label("CT volume", width=80)
                    files = [entry["name"] for entry in dataset["files"]]
                    self._file_combo = ui.ComboBox(0, *(files or ["Import still running..."]))
                with ui.HStack(height=22, spacing=4):
                    ui.Label("Phases", width=80)
                    self._phase_combo = ui.ComboBox(0, *(label for _, label in PHASE_OPTIONS))
                with ui.HStack(height=26, spacing=4):
                    ui.Button(
                        "Run AI segmentation",
                        clicked_fn=self._on_segment,
                        enabled=bool(dataset["files"]) and not self._busy,
                    )
                    ui.Button(
                        "Load 3D scene",
                        clicked_fn=lambda: self._spawn(self.load_scene(dataset["id"])),
                        enabled=bool(dataset.get("scene")) and not self._busy,
                    )
            ui.ProgressBar(self._progress_model, height=16)
            text, color = self._message
            self._message_label = ui.Label(text, word_wrap=True, height=0, style={"color": color})

    def _build_slices(self):
        slices = self.slices
        with ui.VStack(spacing=4, height=0):
            if slices.volume is None:
                text = slices.message or "Select a dataset with a CT file to view its slices."
                ui.Label(text, word_wrap=True, height=0, style={"color": MUTED})
                return
            with ui.HStack(height=22, spacing=4):
                views = list(VIEWS)
                view_combo = ui.ComboBox(views.index(slices.view), *(view.capitalize() for view in views), width=100)
                view_combo.model.add_item_changed_fn(
                    lambda model, _item: self._on_slice_view(views[model.get_item_value_model().as_int])
                )
                windows = slices.volume["windows"]
                names = list(windows)
                window_combo = ui.ComboBox(
                    names.index(slices.window) if slices.window in names else 0,
                    *(
                        f"{name.replace('_', ' ').capitalize()} (W {value['width']}, L {value['level']})"
                        for name, value in windows.items()
                    ),
                )
                window_combo.model.add_item_changed_fn(
                    lambda model, _item: setattr(slices, "window", names[model.get_item_value_model().as_int])
                )
            left, right, top, bottom = VIEWS[slices.view][3]
            with ui.ZStack(height=SLICE_HEIGHT):
                ui.Rectangle(style={"background_color": ui.color(0.0, 0.0, 0.0)})
                ui.ImageWithProvider(slices.provider, fill_policy=ui.IwpFillPolicy.IWP_PRESERVE_ASPECT_FIT)
                with ui.VStack():
                    ui.Label(top, height=0, alignment=ui.Alignment.CENTER_TOP, style=EDGE)
                    with ui.HStack():
                        ui.Label(f" {left}", alignment=ui.Alignment.LEFT_CENTER, style=EDGE)
                        ui.Label(f"{right} ", alignment=ui.Alignment.RIGHT_CENTER, style=EDGE)
                    ui.Label(bottom, height=0, alignment=ui.Alignment.CENTER_BOTTOM, style=EDGE)
            with ui.HStack(height=22, spacing=6):
                index = ui.SimpleIntModel(slices.index[slices.view])
                index.add_value_changed_fn(self._on_slice_index)
                ui.IntSlider(index, min=0, max=slices.count() - 1)
                self._slice_label = ui.Label(
                    slices.position_text(), width=150, alignment=ui.Alignment.RIGHT_CENTER, style={"color": MUTED}
                )
            with ui.HStack(height=22, spacing=6):
                labels = ui.SimpleBoolModel(slices.labels)
                labels.add_value_changed_fn(lambda model: setattr(slices, "labels", model.as_bool))
                ui.CheckBox(labels, width=18, enabled=slices.volume["labels"])
                ui.Label("AI labels", width=90)
                in_3d = ui.SimpleBoolModel(slices.show_in_3d)
                in_3d.add_value_changed_fn(lambda model: setattr(slices, "show_in_3d", model.as_bool))
                ui.CheckBox(in_3d, width=18, enabled=slices.matches_scene)
                ui.Label("Show in 3D")
            if slices.message:
                ui.Label(slices.message, word_wrap=True, height=0, style={"color": BAD})

    def _build_results(self):
        with ui.VStack(spacing=4, height=0):
            if not self.anatomy.loaded:
                ui.Label(
                    "Run AI segmentation, then load the 3D scene to explore the anatomy.",
                    word_wrap=True,
                    height=0,
                    style={"color": MUTED},
                )
                return
            summary = self.anatomy.summary
            for key, values in summary["function"].items():
                ui.Label(
                    f"{VENTRICLES[key]}: ejection fraction {values['ejection_fraction_percent']}% "
                    f"(EDV {values['edv_ml']} mL at phase {values['ed_phase']}, "
                    f"ESV {values['esv_ml']} mL at phase {values['es_phase']})",
                    word_wrap=True,
                    height=0,
                )
            for structure in summary["structures"]:
                self._build_structure_row(structure)
            with ui.HStack(height=24, spacing=4):
                ui.Button("Show all", clicked_fn=self._on_show_all)
                ui.Button("Clear focus", clicked_fn=lambda: self.anatomy.focus(None))
                ui.Button("Front view", clicked_fn=self.anatomy.front_view)
            with ui.HStack(height=24, spacing=4):
                ui.Label("Look", width=40)
                looks = [("color", "Colored"), ("real", "Realistic")]
                if self.anatomy.showcase:  # glass needs the showcase's OmniSurface materials
                    looks.append(("glass", "Glass"))
                for look, label in looks:
                    ui.Button(
                        label,
                        clicked_fn=lambda look=look: self._on_look(look),
                        style={"background_color": SELECTED} if self.anatomy.look == look else {},
                    )
                photoreal = ui.SimpleBoolModel(self.anatomy.is_photoreal())
                photoreal.add_value_changed_fn(lambda model: self.anatomy.set_photoreal(model.as_bool))
                ui.CheckBox(photoreal, width=18, tooltip="Path-traced lighting; clearest with the heartbeat paused")
                ui.Label("Photoreal", width=70)
            if summary["phases"] > 1:
                ui.Label(f"Heartbeat: {summary['phases']} phases, one beat per second", height=0)
                with ui.HStack(height=24, spacing=4):
                    ui.Button("Play", width=60, clicked_fn=self.anatomy.play)
                    ui.Button("Pause", width=60, clicked_fn=self.anatomy.pause)
                    ui.IntSlider(self._phase_model, min=0, max=summary["phases"] - 1)
            ui.Spacer(height=4)
            ui.Label(self._selection_text(), word_wrap=True, height=0)
            ui.Label(
                "AI segmentation for visualization and research only, not for diagnosis.",
                word_wrap=True,
                height=0,
                style={"color": MUTED},
            )

    def _build_structure_row(self, structure: dict):
        key = structure["key"]
        visible = ui.SimpleBoolModel(self.anatomy.is_visible(key))
        visible.add_value_changed_fn(lambda model, key=key: self.anatomy.set_visible(key, model.as_bool))
        with ui.HStack(height=22, spacing=6):
            ui.CheckBox(visible, width=18)
            with ui.VStack(width=14):
                ui.Spacer()
                ui.Rectangle(height=14, style={"background_color": ui.color(*structure["color"]), "border_radius": 3})
                ui.Spacer()
            ui.Button(
                structure["name"],
                clicked_fn=lambda key=key: self.select(key),
                style={"background_color": SELECTED} if key == self._selected else {},
            )
            ui.Label(f"{structure['volume_ml']:.1f} mL", width=72, alignment=ui.Alignment.RIGHT_CENTER)
            ui.Button("Focus", width=52, clicked_fn=lambda key=key: self.focus(key))

    def _selection_text(self) -> str:
        if not self._selected:
            return "Click an organ in the viewport, or a structure name above, to select it."
        structure = self.anatomy.structures[self._selected]
        text = f"Selected: {structure['name']} ({structure['group']}), {structure['volume_ml']:.1f} mL"
        if "volumes_ml" in structure:
            text += f", {min(structure['volumes_ml']):.1f} to {max(structure['volumes_ml']):.1f} mL over the cycle"
        return text

    # Events

    def _dataset(self) -> dict | None:
        return next((dataset for dataset in self._datasets if dataset["id"] == self._dataset_id), None)

    def _select_dataset(self, dataset_id: str):
        self._dataset_id = dataset_id
        self._sync_slices()
        self.frame.rebuild()

    def _sync_slices(self, force: bool = False):
        """Open the selected dataset's CT in the slice viewer when it changed."""
        dataset = self._dataset()
        dataset_id = dataset["id"] if dataset and dataset["files"] else None
        if force or dataset_id != self.slices.dataset_id:
            version = ((dataset or {}).get("scene") or {}).get("created_at", "")
            self._spawn(self.slices.open(self._client, dataset_id, version))

    def _rebuild_slices(self):
        if self._slices_frame:
            self._slices_frame.rebuild()

    def _on_slice_view(self, view: str):
        self.slices.view = view
        self._rebuild_slices()

    def _on_slice_index(self, model):
        self.slices.index[self.slices.view] = model.as_int
        if self._slice_label:
            self._slice_label.text = self.slices.position_text()

    def _on_selection_changed(self):
        if not self.anatomy.loaded:
            return
        paths = omni.usd.get_context().get_selection().get_selected_prim_paths()
        key = next((key for key in map(self.anatomy.structure_at, paths) if key), None)
        if key != self._selected:
            self._selected = key
            self.anatomy.highlight(key)
            self.frame.rebuild()

    async def _load_for_page(self, dataset_id: str):
        """Open the patient the web page shows, when it is not the one in the viewport."""
        if dataset_id not in {dataset["id"] for dataset in self._datasets}:
            await self.refresh()
        await self.load_scene(dataset_id)

    def _on_live_status(self, text: str):
        self._live_text = text
        if self._live_label:
            self._live_label.text = text

    def _camera(self):
        viewport = get_active_viewport()
        return ViewportCameraState(PERSPECTIVE_CAMERA, viewport) if viewport else None

    def _on_cut(self, depth: float):
        """"Look inside" in RTX: the near clipping plane moves through the heart toward its centre."""
        camera = self._camera()
        if camera and self.anatomy.loaded:
            eye, target = camera.position_world, camera.target_world
            fov = self.anatomy.vertical_fov()
            self.anatomy.set_view(eye, target, fov, depth, self._radius())

    def _radius(self) -> float:
        return max((self.anatomy.center_of(key).GetLength() for key in self.anatomy.structures), default=120.0)

    def _set_turntable(self, on: bool):
        if self._turntable:
            self._turntable.cancel()
            self._turntable = None
        if on:
            self._turntable = asyncio.ensure_future(self._orbit())

    async def _orbit(self):
        """Circle the camera around its target, about the scene's up axis, a turn every 20 s."""
        app = omni.kit.app.get_app()
        last = None
        while True:
            await app.next_update_async()
            camera = self._camera()
            now = app.get_time_since_start_s()
            if camera and last is not None:
                eye, target = camera.position_world, camera.target_world
                turn = Gf.Rotation(Gf.Vec3d(0, 0, 1), 18.0 * (now - last))
                camera.set_position_world(target + turn.TransformDir(eye - target), True)
            last = now

    def _on_phase_changed(self, model):
        if self.anatomy.loaded:
            self.anatomy.set_phase(model.as_int)

    def _on_look(self, look: str):
        self.anatomy.set_look(look)
        self.frame.rebuild()

    def _on_show_all(self):
        for key in self.anatomy.structures:
            self.anatomy.set_visible(key, True)
        self.anatomy.focus(None)
        self.frame.rebuild()

    def _on_import(self):
        sample = self._samples[self._sample_combo.model.get_item_value_model().as_int]
        self._spawn(self._run_job(self._client.post(f"/api/samples/{sample['id']}/import"), "Import"))

    def _on_segment(self):
        dataset = self._dataset()
        filename = dataset["files"][self._file_combo.model.get_item_value_model().as_int]["name"]
        phases = PHASE_OPTIONS[self._phase_combo.model.get_item_value_model().as_int][0]
        request = self._client.post(f"/api/datasets/{dataset['id']}/segment", {"file": filename, "phases": phases})
        self._spawn(self._run_job(request, "AI segmentation", scene_for=dataset["id"]))

    async def _run_job(self, request, label: str, scene_for: str | None = None):
        self._busy = True
        self.frame.rebuild()
        try:
            response = await request
            job = response.get("job", response)  # imports also return the new dataset
            if "dataset" in response:
                self._dataset_id = response["dataset"]["id"]
            while job["status"] in ("queued", "running"):
                self._progress_model.set_value(job["progress"])
                self._set_message(f"{label}: {job['message']}")
                await asyncio.sleep(0.5)
                job = await self._client.get(f"/api/jobs/{job['id']}")
            self._progress_model.set_value(job["progress"])
            if job["status"] == "failed":
                raise BackendError(f"{label} failed: {job['message']}")
            self._set_message(f"{label}: done", GOOD)
        finally:
            self._busy = False
            self.frame.rebuild()
        await self.refresh()
        if scene_for:
            await self.load_scene(scene_for)

    def _set_message(self, text: str, color=MUTED):
        self._message = (text, color)
        if self._message_label:
            self._message_label.text = text
            self._message_label.style = {"color": color}

    def _spawn(self, coroutine):
        async def run():
            try:
                await coroutine
            except (BackendError, RuntimeError) as exc:
                self._set_message(str(exc), BAD)

        return asyncio.ensure_future(run())
