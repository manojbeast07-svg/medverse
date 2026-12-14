import asyncio
from collections import OrderedDict
from io import BytesIO
from urllib.parse import urlencode

import numpy as np
import omni.kit.app
import omni.timeline
import omni.ui as ui
import omni.usd
from carb.eventdispatcher import get_eventdispatcher
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade

from .client import BackendClient, BackendError

TEXTURE_NAME = "medverse_ct_slice"
IMAGING_PATH = "/MedVerse/Imaging"
PLANE_PATH = IMAGING_PATH + "/CTSlice"
MATERIAL_PATH = IMAGING_PATH + "/CTSliceMaterial"
# Image columns (left to right) and rows (top to bottom) as RAS directions, the RAS axis each
# view looks along, and the patient directions at the image's left, right, top and bottom edges.
# They match backend/imaging.py: radiological convention, the patient's right on the image left.
VIEWS = {
    "axial": ((-1, 0, 0), (0, -1, 0), 2, "RLAP"),
    "coronal": ((-1, 0, 0), (0, 0, -1), 1, "RLSI"),
    "sagittal": ((0, -1, 0), (0, 0, -1), 0, "APSI"),
}
AXIS_LETTERS = ("LR", "PA", "IS")  # negative and positive end of each RAS axis
CACHE_SIZE = 96  # decoded slice images; a heartbeat in each view fits
BACK_OFFSET_MM = 0.05


def _decode(data: bytes) -> np.ndarray:
    return np.asarray(Image.open(BytesIO(data)).convert("RGBA"))


def _define_plane(stage: Usd.Stage) -> None:
    """A self-lit quad textured with the slice image, on the current edit target."""
    UsdGeom.Scope.Define(stage, IMAGING_PATH)
    mesh = UsdGeom.Mesh.Define(stage, PLANE_PATH)
    # RTX shows no emission on the back of a face, so each side gets a face of its own,
    # the second set just behind the first: points 0-3 and 4-7 are the image corners
    # top-left, top-right, bottom-right, bottom-left.
    mesh.CreateFaceVertexCountsAttr([4, 4])
    mesh.CreateFaceVertexIndicesAttr([0, 1, 2, 3, 4, 7, 6, 5])
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    mesh.CreateDoubleSidedAttr(False)
    primvars = UsdGeom.PrimvarsAPI(mesh)
    primvars.CreatePrimvar("st", Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.vertex).Set(
        [(0, 1), (1, 1), (1, 0), (0, 0)] * 2
    )
    primvars.CreatePrimvar("doNotCastShadows", Sdf.ValueTypeNames.Bool).Set(True)

    material = UsdShade.Material.Define(stage, MATERIAL_PATH)
    reader = UsdShade.Shader.Define(stage, MATERIAL_PATH + "/Primvar")
    reader.CreateIdAttr("UsdPrimvarReader_float2")
    reader.CreateInput("varname", Sdf.ValueTypeNames.Token).Set("st")
    texture = UsdShade.Shader.Define(stage, MATERIAL_PATH + "/Texture")
    texture.CreateIdAttr("UsdUVTexture")
    texture.CreateInput("file", Sdf.ValueTypeNames.Asset).Set(f"dynamic://{TEXTURE_NAME}")
    texture.CreateInput("sourceColorSpace", Sdf.ValueTypeNames.Token).Set("sRGB")
    texture.CreateInput("st", Sdf.ValueTypeNames.Float2).ConnectToSource(reader.ConnectableAPI(), "result")
    texture.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)
    surface = UsdShade.Shader.Define(stage, MATERIAL_PATH + "/Surface")
    surface.CreateIdAttr("UsdPreviewSurface")
    # Emissive only, so the slice shows its grey values whatever the lighting.
    surface.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.0))
    surface.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(texture.ConnectableAPI(), "rgb")
    surface.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(1.0)
    surface.CreateInput("ior", Sdf.ValueTypeNames.Float).Set(1.0)  # no specular glare
    material.CreateSurfaceOutput().ConnectToSource(surface.ConnectableAPI(), "surface")
    UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(material)


class CTSlices:
    """CT slice viewer: slice images from the backend go into a dynamic texture, shown both
    in the panel and on a plane through the anatomy, and follow the heartbeat."""

    def __init__(self, anatomy, on_change=None):
        self.anatomy = anatomy
        self.provider = ui.DynamicTextureProvider(TEXTURE_NAME)
        self.dataset_id: str | None = None
        self.volume: dict | None = None  # slice geometry from the backend
        self.message = ""
        self.view = "axial"
        self.index = dict.fromkeys(VIEWS, 0)
        self.window = "cardiac"
        self.labels = True
        self.show_in_3d = True
        self._on_change = on_change or (lambda: None)
        self._client: BackendClient | None = None
        self._version = ""
        self._token = 0  # discards volume responses that a newer request has superseded
        self._cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._fetching = False
        self._failed: str | None = None  # last URL that failed, not retried until settings change
        self._shown: tuple[str, str, int] | None = None  # (url, view, index) on screen
        self._plane: tuple | None = None  # (stage session layer, view, index) the plane was placed for
        self._update_sub = get_eventdispatcher().observe_event(
            observer_name="medverse.anatomy slices",
            event_name=omni.kit.app.GLOBAL_EVENT_UPDATE,
            on_event=lambda _event: self._update(),
        )

    def destroy(self):
        self._update_sub = None
        stage = self.anatomy.stage
        if stage and stage.GetPrimAtPath(IMAGING_PATH):
            with Usd.EditContext(stage, stage.GetSessionLayer()):
                stage.RemovePrim(IMAGING_PATH)

    async def open(self, client: BackendClient, dataset_id: str | None, version: str = "") -> None:
        """Show a dataset's CT; None shows nothing. The first opening of a file takes a few seconds."""
        self._token += 1
        token = self._token
        self._client, self.dataset_id, self._version = client, dataset_id, version
        self.volume, self._shown, self._failed = None, None, None
        self.message = "Loading CT volume..." if dataset_id else ""
        self._on_change()
        if not dataset_id:
            return
        try:
            volume = await client.get(f"/api/datasets/{dataset_id}/volume", timeout=300)
        except BackendError as exc:
            if token == self._token:
                self.message = str(exc)
                self._on_change()
            return
        if token != self._token:
            return
        self.volume, self.message = volume, ""
        # Start at the heart when its scene is in the viewport, otherwise in the middle of the scan.
        center = self.anatomy.summary["center_ras_mm"] if self.matches_scene else None
        for view in VIEWS:
            self.index[view] = self.index_at(view, center)
        self._on_change()

    @property
    def matches_scene(self) -> bool:
        """Whether the open CT is the one the anatomy in the viewport was segmented from."""
        summary = self.anatomy.summary
        return bool(
            self.volume
            and self.anatomy.loaded
            and summary["dataset_id"] == self.dataset_id
            and summary["source_file"] == self.volume["file"]
        )

    def count(self, view: str | None = None) -> int:
        return self.volume["slices"][view or self.view]

    def position_mm(self, view: str, index: int) -> float:
        """RAS coordinate of a slice along its view's axis."""
        axis = VIEWS[view][2]
        low, high = (corner[axis] for corner in self.volume["bounds_ras_mm"])
        return low + (index + 0.5) * (high - low) / self.count(view)

    def index_at(self, view: str, point) -> int:
        """Slice through an RAS point; the middle slice for None."""
        count = self.count(view)
        if point is None:
            return count // 2
        axis = VIEWS[view][2]
        low, high = (corner[axis] for corner in self.volume["bounds_ras_mm"])
        return min(count - 1, max(0, int((point[axis] - low) / (high - low) * count)))

    def move_to(self, scene_point) -> None:
        """Move every view's slice through a point of the anatomy scene."""
        if self.matches_scene:
            center = self.anatomy.summary["center_ras_mm"]
            point = [scene_point[axis] + center[axis] for axis in range(3)]
            for view in VIEWS:
                self.index[view] = self.index_at(view, point)

    def position_text(self) -> str:
        position = self.position_mm(self.view, self.index[self.view])
        letter = AXIS_LETTERS[VIEWS[self.view][2]][position >= 0]
        return f"{self.index[self.view] + 1} / {self.count()}, {letter} {abs(position):.1f} mm"

    # Slice images

    def _request(self) -> tuple[str, str]:
        """URL of the slice to show, and the same URL without the phase."""
        params = {
            "file": self.volume["file"],
            "view": self.view,
            "index": self.index[self.view],
            "window": self.window,
            "labels": "true" if self.labels else "false",
            "v": self._version,
        }
        phase = 0
        if self.matches_scene:
            anatomy = self.anatomy
            # The slices outline what the viewport shows: the focused structure, or the visible ones.
            shown = [anatomy.focused] if anatomy.focused else [k for k in anatomy.structures if anatomy.is_visible(k)]
            if len(shown) < len(anatomy.structures):
                params["structures"] = ",".join(shown)
            if anatomy.summary["phases"] == self.volume["phases"]:
                timeline = omni.timeline.get_timeline_interface()
                time_code = timeline.get_current_time() * timeline.get_time_codes_per_seconds()
                phase = round(time_code) % self.volume["phases"]
        base = f"/api/datasets/{self.dataset_id}/slice.png?"
        return base + urlencode({**params, "phase": phase}), base + urlencode(params)

    def _update(self) -> None:
        """Runs every frame: shows the slice the settings and the heartbeat call for."""
        if self.volume and self._client:
            url, same_slice = self._request()
            if not (self._shown and self._shown[0] == url):
                image = self._cache.get(url)
                if image is not None:
                    self._cache.move_to_end(url)
                    self._show(url, image)
                elif not self._fetching and url != self._failed:
                    self._fetching = True
                    asyncio.ensure_future(self._fetch(url, same_slice))
        self._sync_plane()

    async def _fetch(self, url: str, same_slice: str) -> None:
        try:
            image = await asyncio.to_thread(_decode, await self._client.get_bytes(url))
        except (BackendError, OSError) as exc:
            self._failed = url
            self.message = f"Could not load the slice: {exc}"
            self._on_change()
            return
        finally:
            self._fetching = False
        self._cache[url] = image
        while len(self._cache) > CACHE_SIZE:
            self._cache.popitem(last=False)
        if self.message:
            self.message = ""
            self._on_change()
        # During playback the phase moves on while a slice loads; show it anyway if the
        # slice is otherwise unchanged, so the image keeps pace until the cache fills.
        if self.volume and self._request()[1] == same_slice:
            self._show(url, image)

    def _show(self, url: str, image: np.ndarray) -> None:
        height, width = image.shape[:2]
        self.provider.set_data_array(image, [width, height])
        self._shown = (url, self.view, self.index[self.view])

    # The slice plane in the viewport

    def _points(self, view: str, index: int) -> list[Gf.Vec3f]:
        """Scene-space points of the slice plane; see _define_plane."""
        columns, rows, axis, _ = VIEWS[view]
        low, high = (np.array(corner, float) for corner in self.volume["bounds_ras_mm"])
        columns, rows = np.array(columns, float), np.array(rows, float)
        top_left = np.where(columns + rows < 0, high, low)
        top_left[axis] = self.position_mm(view, index)
        across = columns * (high - low)
        down = rows * (high - low)
        center = np.array(self.anatomy.summary["center_ras_mm"])
        corners = [top_left + offset - center for offset in (0, across, across + down, down)]
        normal = np.cross(across, down)  # the front of the first face
        back = -BACK_OFFSET_MM * normal / np.linalg.norm(normal)
        return [Gf.Vec3f(*point) for point in corners + [corner + back for corner in corners]]

    def _sync_plane(self) -> None:
        stage = self.anatomy.stage
        if not stage:
            return
        prim = stage.GetPrimAtPath(PLANE_PATH)
        visible = bool(self._shown and self.show_in_3d and self.matches_scene)
        if not visible:
            if prim and self._plane is not None:
                with Usd.EditContext(stage, stage.GetSessionLayer()):
                    UsdGeom.Imageable(prim).GetVisibilityAttr().Set(UsdGeom.Tokens.invisible)
            self._plane = None
            return
        _, view, index = self._shown
        placement = (stage.GetSessionLayer().identifier, view, index)
        if prim and self._plane == placement:
            return
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            if not prim:
                _define_plane(stage)
                # Clicks go through the slice to the organs behind it.
                omni.usd.get_context().set_pickable(PLANE_PATH, False)
            mesh = UsdGeom.Mesh(stage.GetPrimAtPath(PLANE_PATH))
            points = self._points(view, index)
            mesh.GetPointsAttr().Set(points)
            low = Gf.Vec3f(*(min(point[i] for point in points) for i in range(3)))
            high = Gf.Vec3f(*(max(point[i] for point in points) for i in range(3)))
            mesh.GetExtentAttr().Set([low, high])
            mesh.GetVisibilityAttr().Set(UsdGeom.Tokens.inherited)
        self._plane = placement
