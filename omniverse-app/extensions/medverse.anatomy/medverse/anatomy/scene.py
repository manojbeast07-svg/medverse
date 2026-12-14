import asyncio
import math

import numpy as np
import omni.kit.app
import omni.timeline
import omni.usd
from omni.kit.viewport.utility import frame_viewport_prims, get_active_viewport
from omni.kit.viewport.utility.camera_state import ViewportCameraState
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade, Vt

HIGHLIGHT_GLOW = 0.35
FOCUS_OPACITY = 0.08
# The realistic look, as in the Heart Explorer web demo: tissue rather than teaching colors.
# Linear RGB, roughness, clearcoat, opacity. Blood pools are blood: bright when oxygen-rich.
REALISTIC = {
    "heart_surface": ((0.20, 0.012, 0.009), 0.36, 0.9, 1.0),
    "myocardium": ((0.30, 0.028, 0.022), 0.40, 0.7, 1.0),
    "left_ventricle": ((0.45, 0.010, 0.014), 0.22, 1.0, 1.0),
    "left_atrium": ((0.48, 0.016, 0.018), 0.22, 1.0, 1.0),
    "right_ventricle": ((0.11, 0.006, 0.012), 0.22, 1.0, 1.0),
    "right_atrium": ((0.14, 0.008, 0.016), 0.22, 1.0, 1.0),
    "aorta": ((0.70, 0.35, 0.29), 0.42, 0.6, 1.0),
    "pulmonary_artery": ((0.60, 0.28, 0.25), 0.42, 0.6, 1.0),
    "inferior_vena_cava": ((0.15, 0.035, 0.07), 0.38, 0.5, 1.0),
    "trachea": ((0.78, 0.63, 0.53), 0.58, 0.25, 1.0),
    "esophagus": ((0.57, 0.24, 0.16), 0.48, 0.35, 1.0),
    "lungs": ((0.77, 0.33, 0.31), 0.85, 0.0, 0.16),
    "ribs": ((0.88, 0.81, 0.69), 0.55, 0.15, 0.24),
    "spine": ((0.83, 0.75, 0.61), 0.58, 0.1, 1.0),
}
# The "glass" look, for RTX only: the heart's wall as glass that light passes through and bends in,
# around the blood in its teaching colors. Glass parts: (tint, depth in mm at which the tint is
# reached, so the glass shows most where light crosses the most of it, roughness, coat, thin-walled).
GLASS = {
    "heart_surface": ((0.97, 0.90, 0.92), 40.0, 0.02, 1.0, False),  # nearly clear, crisply coated
    "myocardium": ((0.92, 0.45, 0.52), 8.0, 0.04, 0.0, False),  # rose glass, deepest where the muscle is thick
}
GLASS_COLORED = (
    "left_ventricle", "left_atrium", "right_ventricle", "right_atrium", "aorta", "pulmonary_artery", "inferior_vena_cava",
)
# The page's oxygen view: which blood carries oxygen, in linear RGB: teaching red and blue, or the
# true bright and dark reds. The heart's wall fades so the blood shows.
OXYGEN_PARTS = {
    "left_atrium": "rich", "left_ventricle": "rich", "aorta": "rich",
    "inferior_vena_cava": "poor", "right_atrium": "poor", "right_ventricle": "poor", "pulmonary_artery": "poor",
}
OXYGEN_LOOKS = {
    "oxygen-teaching": {"rich": (0.807, 0.019, 0.028), "poor": (0.028, 0.133, 0.823)},
    "oxygen-true": {"rich": (0.665, 0.010, 0.016), "poor": (0.072, 0.003, 0.010)},
}
OXYGEN_WALL = 0.12  # the muscle's opacity in the oxygen view
GLASS_ABBE = 40.0  # dispersion: path tracing splits light into faint rainbow fringes, as glass does

REAL_TIME_MODE = "RealTimePathTracing"  # RTX - Real-Time 2.0
PHOTOREAL_MODE = "PathTracing"  # RTX - Interactive (Path Tracing)
# Kit's navigable session camera; the scene's own camera is only a viewpoint to copy.
PERSPECTIVE_CAMERA = "/OmniverseKit_Persp"
SURFACE_KEY = "heart_surface"
EXPLODE_MM = 55  # as far as "Take apart" moves each part, as in the Heart Explorer page
# The RTX showcase scene's OmniSurface inputs for the UsdPreviewSurface ones the viewer edits.
MDL_INPUTS = {
    "diffuseColor": "diffuse_reflection_color",
    "roughness": "specular_reflection_roughness",
    "clearcoat": "coat_weight",
    "clearcoatRoughness": "coat_roughness",
    "opacity": "geometry_opacity",
    "emissiveColor": "emission_color",
}
GLOW_NITS = 2500.0  # OmniSurface emission for a highlighted structure
SWUNG_LIGHTS = ("/MedVerse/Lights/Key", "/MedVerse/Lights/Rim")  # the showcase lights that cast shadows
CINEMATIC_FSTOP = 2.8  # path tracing's lens: a shallow depth of field, focused at the view's target
FOCUSED_FSTOP = 0.35  # wider, once focused on a part: the rest falls away
TISSUE_RECOMPILE_UPDATES = 60  # about a second
SWUNG_FILL = 0.3  # of the dome's soft fill left once the lights have swung 90 degrees or more
CELLS_PATH = "/MedVerse/Blood"  # the page's red blood cells, on the session layer
INFARCT_PARTS = ("heart_surface", "myocardium", "left_ventricle")  # a heart attack's starved patch is in these, as on the page
# Blood in linear RGB, (oxygen-poor, oxygen-rich): dark and bright red, or the teaching blue and red.
CELL_COLORS = {
    "real": ((0.067, 0.002, 0.009), (0.75, 0.011, 0.019)),
    "color": ((0.074, 0.24, 1.0), (1.0, 0.044, 0.037)),
}
CELL_LEAD = 2.2  # the cell a ride follows, this much larger
CORONARY_PATH = "/MedVerse/Coronary"  # the page's front coronary artery, its clot and stent, on the session layer
INSTRUMENTS_PATH = "/MedVerse/Instruments"  # an operation's instruments from the page, on the session layer
INSTRUMENT_LOOKS = {  # linear RGB, roughness, metalness, glow (emission, lux; 0 for none), see-through
    "Metal": ((0.78, 0.8, 0.82), 0.16, 1.0, 0.0, False),  # the stent
    "Wire": ((0.9, 0.93, 0.95), 0.25, 0.3, 300.0, False),  # the guide wire: bright, as on an X-ray, inside the see-through artery
    "Lead": ((0.86, 0.88, 0.9), 0.42, 0.0, 0.0, False),  # pacemaker leads: white silicone
    "Catheter": ((0.05, 0.22, 0.85), 0.3, 0.0, 0.0, False),  # the ablation catheter: blue plastic
    "Titanium": ((0.6, 0.62, 0.65), 0.28, 1.0, 0.0, False),  # the pacemaker
    "Header": ((0.82, 0.92, 0.96), 0.04, 0.0, 0.0, True),  # its clear header, where the leads plug in
    "Balloon": ((0.45, 0.72, 1.0), 0.08, 0.0, 0.0, True),
    "Dye": ((0.9, 0.97, 1.0), 0.3, 0.0, 2500.0, False),  # X-ray dye down the artery, glowing
    "Scar": ((0.45, 0.14, 0.03), 0.5, 0.0, 150.0, False),  # a burn, still warm
    "Spark": ((1.0, 0.86, 0.32), 0.4, 0.0, 5000.0, False),  # a stray electrical spark
}
TUBE_LOOKS = {"wire": "Wire", "atrialLead": "Lead", "ventricularLead": "Lead", "catheter": "Catheter", "dye": "Dye"}
MOST_SCARS = 12
INSTRUMENTS_MADE = 3  # how the instruments are made: ones made otherwise (an older extension's) are made anew
CORONARY_LOOKS = {  # linear RGB, roughness, metalness
    "Artery": ((0.38, 0.025, 0.035), 0.32, 0.0),
    "Clot": ((0.022, 0.0, 0.002), 0.55, 0.0),
    "Stent": ((0.7, 0.74, 0.76), 0.2, 1.0),
}
PRESS_DEPTH = 0.11  # of the heart's depth, front to back, a chest compression squashes it, as on the page
# A full breath in, as on the page (three/anatomy.ts): the heart and vessels ride down with the
# diaphragm (mm); the lungs and rib cage grow about their middles, and the ribs lift (mm).
BREATH_DROP_MM = 6.0
BREATH_GROW = {"Lungs": ("lungs", (0.03, 0.045, 0.06), 0.0), "Skeleton": ("ribs", (0.02, 0.035, 0.01), 2.0)}
POSE_OPS = ("xformOp:scale:press", "xformOp:translate:breath", "xformOp:scale:breath")  # outermost first


def _red_cell(segments: int = 24, steps: int = 10) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """A red blood cell of radius 1 about the Y axis, as the page draws it (three/blood.ts): a disc
    dimpled on both faces. Its points, smooth normals and triangle indices."""
    def half(r):
        return 0.5 * np.sqrt(np.maximum(0.0, 1 - r * r)) * (0.207 + 2.003 * r * r - 1.123 * r**4)

    r = np.sin(np.arange(steps + 1) / steps * np.pi / 2)
    radius = np.concatenate([r, r[-2::-1]])
    height = np.concatenate([half(r), -half(r[-2::-1])])
    # Outward normals of the profile, from its slope: up on the top face, down on the bottom.
    dr, dh = np.gradient(radius), np.gradient(height)
    normal_r, normal_h = -dh, dr
    length = np.maximum(np.hypot(normal_r, normal_h), 1e-6)
    normal_r, normal_h = normal_r / length, normal_h / length
    angle = np.arange(segments) / segments * 2 * np.pi
    cos, sin = np.cos(angle)[:, None], np.sin(angle)[:, None]
    count = len(radius)
    grid = (segments, count)
    points = np.stack([radius * cos, np.broadcast_to(height, grid), radius * sin], axis=-1).reshape(-1, 3)
    normals = np.stack([normal_r * cos, np.broadcast_to(normal_h, grid), normal_r * sin], axis=-1).reshape(-1, 3)
    faces = []
    for a in range(segments):
        b = (a + 1) % segments
        for i in range(count - 1):
            p00, p01, p10, p11 = a * count + i, a * count + i + 1, b * count + i, b * count + i + 1
            faces += [(p00, p10, p11), (p00, p11, p01)]
    return points.astype(np.float32), normals.astype(np.float32), np.asarray(faces, dtype=np.int32)


def _tumbles(count: int) -> list[tuple[np.ndarray, float, float]]:
    """Each cell's tumble (axis, turns a second in radians, start), as the page makes them
    (three/BloodFlow.tsx), so the cells turn alike in both pictures."""
    seed = 7

    def random() -> float:
        nonlocal seed
        seed = (seed * 16807) % 2147483647
        return (seed - 1) / 2147483646

    tumbles = []
    for _ in range(count):
        axis = np.array([random() - 0.5, random() - 0.5, random() - 0.5])
        axis /= np.linalg.norm(axis)
        speed = 1.5 + 3 * random()
        tumbles.append((axis, speed, random() * 2 * np.pi))
    return tumbles


def _picture_height(camera: UsdGeom.Camera, viewport) -> float:
    """The camera's aperture height in the rendered picture: RTX matches the aperture's width to the
    picture's, so its height follows the picture's shape."""
    width, height = (viewport.full_resolution if viewport else None) or (16, 9)
    return (camera.GetHorizontalApertureAttr().Get() or 20.955) * height / width


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = min(1.0, max(0.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3 - 2 * t)


class AnatomyScene:
    """Viewport actions on an opened MedVerse anatomy stage.

    Highlighting, focus and visibility are authored on the session layer, so they
    never modify the scene file produced by the backend.
    """

    def __init__(self):
        self.summary: dict | None = None  # scene description from the backend
        self.dataset_id: str | None = None
        self.opened = 0  # scenes opened so far: the live link applies the page's view to each new one
        self.structures: dict[str, dict] = {}
        self.focused: str | None = None
        self.shown: set[str] | None = None  # the parts the page shows, the rest faded; None for all
        self._artery_open = False  # the artery is see-through, with instruments inside it
        self.look = "color"
        self.explode = 0.0
        self._directions: dict[str, Gf.Vec3d] = {}  # where "take apart" moves each part
        self._subsurface: dict[str, float] = {}  # each showcase material's own scattering
        self._fill: dict[str, float] = {}  # each dome light's own intensity in the open scene
        self._squeeze: dict[str, float] = {}  # moving parts squeezing other than as scanned (see set_squeeze)
        self._rest = 0  # the moment of the beat they stay near: the fullest
        self._moments: dict[str, tuple[np.ndarray, np.ndarray] | None] = {}  # each part's scanned points and normals, by moment
        self._cells_look: str | None = None  # the look the red blood cells were colored for, None before they exist
        self._opened = False  # cut open ("Look inside"), the heart's parts letting light in (see _let_light_in)
        self._press = 0.0  # how far down a chest compression has the anatomy (see set_press)
        self._breath = 0.0  # how far in a breath is (see set_breath)
        self._middles: dict[str, Gf.Vec3d] = {}  # of the parts breathing grows about
        self._tumbles: list = []

    @property
    def stage(self) -> Usd.Stage | None:
        return omni.usd.get_context().get_stage()

    @property
    def loaded(self) -> bool:
        stage = self.stage
        return bool(self.summary and stage and stage.GetPrimAtPath("/MedVerse/Anatomy"))

    @property
    def showcase(self) -> bool:
        """Whether the RTX showcase scene is open: detailed, smoothly beating, OmniSurface tissue."""
        return bool(self.summary and self.summary.get("cinematic_camera_path"))

    async def open(self, summary: dict, dataset_id: str | None = None) -> None:
        # Once a client presentation is built, its RTX showcase scene replaces the segmentation's.
        if summary.get("showcase"):
            summary = {**summary, **summary["showcase"]}
        opened, error = await omni.usd.get_context().open_stage_async(summary["usd_path"])
        if not opened:
            raise RuntimeError(f"Could not open {summary['usd_path']}: {error}")
        self.summary = summary
        self.dataset_id = dataset_id
        self.structures = {structure["key"]: structure for structure in summary["structures"]}
        self.focused = None
        self.shown = None
        self._artery_open = False
        self.explode = 0.0
        # A new stage starts from the scene's own materials: tissue in the showcase.
        self.look = "real" if self.showcase else "color"
        self._subsurface = {}
        self._fill = {}
        self._squeeze = {}
        self._moments = {}
        self._cells_look = None
        self._opened = False
        self._press = 0.0
        self._breath = 0.0
        self._middles = {}
        for key, structure in self.structures.items():
            rtx = UsdShade.Shader.Get(self.stage, structure["material_path"] + "/OmniSurface")
            if rtx and rtx.GetInput("subsurface_weight"):
                self._subsurface[key] = rtx.GetInput("subsurface_weight").Get()
        self._directions = {}
        for key, structure in self.structures.items():
            if structure["group"] in ("Heart", "Vessels") and key != SURFACE_KEY:
                center = self.center_of(key)
                self._directions[key] = center.GetNormalized() if center.GetLength() > 1e-6 else Gf.Vec3d(0)
        omni.timeline.get_timeline_interface().set_looping(True)
        # Let the viewport finish its own first-open framing before placing the camera.
        for _ in range(3):
            await omni.kit.app.get_app().next_update_async()
        self.front_view()
        self.opened += 1
        asyncio.ensure_future(self._compile_tissue_again(self.opened))

    async def _compile_tissue_again(self, opened: int) -> None:
        """Just after the app starts, RTX can fail to compile the showcase's own tissue material
        (MedVerseTissue.mdl) and silently draw display colours instead; a change to one of its
        uniform inputs, too small to see, has it compiled again once the scene has settled."""
        for _ in range(TISSUE_RECOMPILE_UPDATES):
            await omni.kit.app.get_app().next_update_async()
        stage = self.stage
        if self.opened != opened or not stage:
            return
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for structure in self.structures.values():
                shader = UsdShade.Shader.Get(stage, structure["material_path"] + "/OmniSurface")
                detail = shader.GetInput("detail") if shader else None
                if detail and detail.GetAttr().IsValid():
                    detail.Set(float(detail.Get() or 0.0) + 1e-4)

    def front_view(self) -> None:
        """Look at the heart from the patient's front, as the scene's anterior camera does."""
        viewport = get_active_viewport()
        if not (viewport and self.loaded):
            return
        stage = self.stage
        anterior = UsdGeom.Camera(stage.GetPrimAtPath(self.summary["camera_path"]))
        eye = anterior.ComputeLocalToWorldTransform(Usd.TimeCode.Default()).ExtractTranslation()
        viewport.camera_path = PERSPECTIVE_CAMERA
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            focal_length = anterior.GetFocalLengthAttr().Get()
            UsdGeom.Camera(stage.GetPrimAtPath(PERSPECTIVE_CAMERA)).GetFocalLengthAttr().Set(focal_length)
        camera = ViewportCameraState(PERSPECTIVE_CAMERA, viewport)
        camera.set_position_world(Gf.Vec3d(eye), False)
        camera.set_target_world(Gf.Vec3d(0.0, 0.0, 0.0), True)

    def structure_at(self, path: str) -> str | None:
        for key, structure in self.structures.items():
            if path == structure["prim_path"] or path.startswith(structure["prim_path"] + "/"):
                return key
        return None

    def select(self, key: str | None) -> None:
        paths = [self.structures[key]["prim_path"]] if key else []
        omni.usd.get_context().get_selection().set_selected_prim_paths(paths, True)

    def _set_input(self, key: str, name: str, value, type_name: Sdf.ValueTypeName) -> None:
        path = self.structures[key]["material_path"]
        shader = UsdShade.Shader.Get(self.stage, path + "/Surface")
        if shader:
            shader.CreateInput(name, type_name).Set(value)
        # RTX renders the showcase's OmniSurface, so the same change goes there too.
        rtx = UsdShade.Shader.Get(self.stage, path + "/OmniSurface")
        if rtx and name in MDL_INPUTS:
            rtx.CreateInput(MDL_INPUTS[name], type_name).Set(value)
            if name == "opacity":
                rtx.CreateInput("enable_opacity", Sdf.ValueTypeNames.Bool).Set(value < 1)
            if name == "emissiveColor":
                glowing = any(value)
                rtx.CreateInput("emission_weight", Sdf.ValueTypeNames.Float).Set(1.0 if glowing else 0.0)
                rtx.CreateInput("emission_intensity", Sdf.ValueTypeNames.Float).Set(GLOW_NITS)

    def highlight(self, key: str | None) -> None:
        """Make the given structure glow in its own color; None clears the glow."""
        stage = self.stage
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for structure_key, structure in self.structures.items():
                glow = Gf.Vec3f(*structure["color"]) * HIGHLIGHT_GLOW if structure_key == key else Gf.Vec3f(0.0)
                self._set_input(structure_key, "emissiveColor", glow, Sdf.ValueTypeNames.Color3f)

    def _base_opacity(self, key: str) -> float:
        teaching = self.look == "color" or self.look in OXYGEN_LOOKS
        if not teaching and key in REALISTIC:
            opacity = REALISTIC[key][3]
        else:
            opacity = self.structures[key]["opacity"]
        if key == SURFACE_KEY:
            # The outer surface hides the parts inside (or bends the view of them, as glass); it is
            # left out of the teaching colors, and fades as the parts are taken apart.
            opacity *= 0.0 if teaching else 1 - _smoothstep(0.05, 0.4, self.explode)
        if key == "myocardium" and self.look in OXYGEN_LOOKS:
            opacity = min(opacity, OXYGEN_WALL)
        return opacity

    def set_look(self, look: str) -> None:
        """"real" shows tissue colors and a wet finish; "color" the scene's teaching colors; "glass"
        (RTX only) the heart's wall as glass around the blood in its teaching colors; "oxygen-teaching"
        and "oxygen-true" the blood by its oxygen (OXYGEN_LOOKS), the wall faded."""
        self.look = look
        oxygen = OXYGEN_LOOKS.get(look)
        stage = self.stage
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for key, structure in self.structures.items():
                color, roughness, clearcoat, _ = REALISTIC.get(key, (structure["color"], 0.45, 0.25, 1.0))
                flat = look == "color" or oxygen is not None or (look == "glass" and key in GLASS_COLORED)
                glass = GLASS.get(key) if look == "glass" else None
                if flat:
                    color, roughness, clearcoat = structure["color"], 0.45, 0.25
                if oxygen and key in OXYGEN_PARTS:
                    color = oxygen[OXYGEN_PARTS[key]]
                if glass:
                    roughness, clearcoat = glass[2], glass[3]
                self._set_input(key, "diffuseColor", Gf.Vec3f(*color), Sdf.ValueTypeNames.Color3f)
                self._set_input(key, "roughness", roughness, Sdf.ValueTypeNames.Float)
                self._set_input(key, "clearcoat", clearcoat, Sdf.ValueTypeNames.Float)
                self._set_input(key, "clearcoatRoughness", 0.01 if look == "color" or oxygen else 0.12, Sdf.ValueTypeNames.Float)
                rtx = UsdShade.Shader.Get(stage, structure["material_path"] + "/OmniSurface")
                if not rtx:
                    continue
                # Light scatters inside tissue; the teaching colors and glass stay clear of it.
                if key in self._subsurface:
                    weight = 0.0 if flat or glass else self._subsurface[key]
                    rtx.CreateInput("subsurface_weight", Sdf.ValueTypeNames.Float).Set(weight)
                # The tissue's mottling, bumps and fat (MedVerseTissue.mdl) are for the realistic
                # look; anything else shows the material plain.
                detail = rtx.GetInput("detail")
                if detail and (flat or glass):
                    detail.Set(0.0)
                elif detail:
                    detail.GetAttr().Clear()  # back to the scene's own value
                if key in GLASS:  # only these get glass inputs: thin_walled is uniform, and recompiles
                    tint, depth, _, _, thin = glass or ((1.0, 1.0, 1.0), 0.0, 0.0, 0.0, False)
                    rtx.CreateInput("enable_specular_transmission", Sdf.ValueTypeNames.Bool).Set(bool(glass))
                    rtx.CreateInput("specular_transmission_weight", Sdf.ValueTypeNames.Float).Set(1.0 if glass else 0.0)
                    rtx.CreateInput("specular_transmission_color", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*tint))
                    rtx.CreateInput("specular_transmission_scattering_depth", Sdf.ValueTypeNames.Float).Set(depth)
                    rtx.CreateInput("specular_transmission_dispersion_abbe", Sdf.ValueTypeNames.Float).Set(GLASS_ABBE)
                    rtx.CreateInput("thin_walled", Sdf.ValueTypeNames.Bool).Set(thin)
        self.focus(self.focused, frame=False)

    @staticmethod
    def set_photoreal(on: bool) -> None:
        """Switch the viewport between RTX real-time and path tracing."""
        viewport = get_active_viewport()
        if viewport:
            viewport.set_hd_engine("rtx", PHOTOREAL_MODE if on else REAL_TIME_MODE)

    @staticmethod
    def is_photoreal() -> bool:
        viewport = get_active_viewport()
        return bool(viewport and viewport.render_mode == PHOTOREAL_MODE)

    def fade_others(self, keys: list[str] | None) -> None:
        """Show these parts, the rest faded, as the page's tour and operations do; None shows all."""
        shown = set(keys) if keys else None
        if shown == self.shown:
            return
        self.shown = shown
        self.focus(self.focused, frame=False)

    def focus(self, key: str | None, frame: bool = True) -> None:
        """Fade every other structure and frame this one; None restores all opacities. The parts
        the page fades (fade_others) stay faded."""
        self.focused = key
        stage = self.stage
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for structure_key, structure in self.structures.items():
                opacity = self._base_opacity(structure_key)
                if (key is not None and structure_key != key) or (self.shown is not None and structure_key not in self.shown):
                    opacity = min(opacity, FOCUS_OPACITY)
                self._set_input(structure_key, "opacity", opacity, Sdf.ValueTypeNames.Float)
                # RTX renders partial opacity as refraction; ior 1 keeps faded organs undistorted.
                self._set_input(structure_key, "ior", 1.0 if opacity < 1 else 1.5, Sdf.ValueTypeNames.Float)
                # Faded organs, and glass, should not darken the parts behind them with shadows.
                prim = stage.GetPrimAtPath(structure["prim_path"])
                glass = self.look == "glass" and structure_key in GLASS
                UsdGeom.PrimvarsAPI(prim).CreatePrimvar("doNotCastShadows", Sdf.ValueTypeNames.Bool).Set(opacity < 1 or glass)
        if key and frame:
            frame_viewport_prims(get_active_viewport(), [self.structures[key]["prim_path"]])

    def center_of(self, key: str) -> Gf.Vec3d:
        """Middle of a structure's bounding box in the current phase, in scene millimetres."""
        timeline = omni.timeline.get_timeline_interface()
        time = Usd.TimeCode(timeline.get_current_time() * timeline.get_time_codes_per_seconds())
        prim = self.stage.GetPrimAtPath(self.structures[key]["prim_path"])
        bounds = UsdGeom.BBoxCache(time, [UsdGeom.Tokens.default_]).ComputeWorldBound(prim)
        return bounds.ComputeAlignedRange().GetMidpoint()

    def set_visible(self, key: str, visible: bool) -> None:
        stage = self.stage
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            imageable = UsdGeom.Imageable(stage.GetPrimAtPath(self.structures[key]["prim_path"]))
            imageable.GetVisibilityAttr().Set(UsdGeom.Tokens.inherited if visible else UsdGeom.Tokens.invisible)

    def is_visible(self, key: str) -> bool:
        stage = self.stage
        if not stage:  # a new stage is being opened
            return False
        imageable = UsdGeom.Imageable(stage.GetPrimAtPath(self.structures[key]["prim_path"]))
        return imageable.GetVisibilityAttr().Get() != UsdGeom.Tokens.invisible

    def play(self) -> None:
        omni.timeline.get_timeline_interface().play()

    def pause(self) -> None:
        omni.timeline.get_timeline_interface().pause()

    def set_phase(self, phase: int) -> None:
        timeline = omni.timeline.get_timeline_interface()
        timeline.set_current_time(phase / timeline.get_time_codes_per_seconds())

    # The live view: what the Heart Explorer page shows, in RTX (see live.py).

    def set_view(self, eye, target, fov_degrees: float, cut: float = 0.0, radius: float = 120.0) -> None:
        """Look from `eye` at `target` (scene millimetres) with a vertical field of view; `cut`
        (0..1) clips away the near side, as the page's "Look inside" does, past the centre at 1."""
        viewport = get_active_viewport()
        if not (viewport and self.loaded):
            return
        stage = self.stage
        viewport.camera_path = PERSPECTIVE_CAMERA
        camera = UsdGeom.Camera(stage.GetPrimAtPath(PERSPECTIVE_CAMERA))
        eye, target = Gf.Vec3d(*eye), Gf.Vec3d(*target)
        distance = (eye - target).GetLength()
        near = max(1.0, distance - radius * (1 - 1.15 * cut)) if cut > 0.005 else 1.0
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            height = _picture_height(camera, viewport)
            camera.GetFocalLengthAttr().Set(height / (2 * math.tan(math.radians(fov_degrees) / 2)))
            camera.GetClippingRangeAttr().Set(Gf.Vec2f(near, 100_000.0))
            camera.GetFocusDistanceAttr().Set(float(distance))
        self._let_light_in(cut > 0.005)
        state = ViewportCameraState(PERSPECTIVE_CAMERA, viewport)
        state.set_position_world(eye, False)
        state.set_target_world(target, True)

    def set_press(self, amount: float) -> None:
        """A chest compression, `amount` of the way down (0 to 1): the anatomy squashed front to back,
        between breastbone and spine, about the heart's centre, as the page does for CPR."""
        if abs(amount - self._press) >= 1e-3:
            self._press = amount
            self._pose()

    def set_breath(self, amount: float) -> None:
        """Breathe, `amount` of the way in (0 out, 1 in), as the page illustrates it: the lungs fill,
        the rib cage widens and lifts, and the heart and vessels ride down with the diaphragm."""
        if abs(amount - self._breath) >= 1e-3:
            self._breath = amount
            self._pose()

    def _pose(self) -> None:
        """Each group's compression and breath, on the session layer: the compression about the
        heart's centre outermost, then the breath."""
        stage = self.stage
        if not stage:
            return
        groups = {structure["group"]: Sdf.Path(structure["prim_path"]).GetParentPath() for structure in self.structures.values()}
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for group, path in groups.items():
                prim = stage.GetPrimAtPath(path)
                if not prim or not prim.IsA(UsdGeom.Xformable):
                    continue
                values = {}
                if self._press > 0:
                    values[POSE_OPS[0]] = (Sdf.ValueTypeNames.Float3, Gf.Vec3f(1.0, 1.0 - PRESS_DEPTH * self._press, 1.0))
                breath = self._breath
                if breath > 0 and group in ("Heart", "Vessels"):
                    values[POSE_OPS[1]] = (Sdf.ValueTypeNames.Double3, Gf.Vec3d(0.0, 0.0, -BREATH_DROP_MM * breath))
                elif breath > 0 and group in BREATH_GROW:
                    key, grow, lift = BREATH_GROW[group]
                    middle = self._middle_of(key)
                    scale = Gf.Vec3d(*(1.0 + k * breath for k in grow))
                    shift = Gf.Vec3d(*(middle[i] - scale[i] * middle[i] for i in range(3))) + Gf.Vec3d(0.0, 0.0, lift * breath)
                    values[POSE_OPS[1]] = (Sdf.ValueTypeNames.Double3, shift)
                    values[POSE_OPS[2]] = (Sdf.ValueTypeNames.Float3, Gf.Vec3f(*map(float, scale)))
                for op in POSE_OPS:
                    if op in values:
                        prim.CreateAttribute(op, values[op][0]).Set(values[op][1])
                    elif prim.GetAttribute(op):
                        prim.GetAttribute(op).Clear()
                order = UsdGeom.Xformable(prim).GetXformOpOrderAttr()
                if values:
                    order.Set([op for op in POSE_OPS if op in values])
                else:
                    order.Clear()

    def _middle_of(self, key: str) -> Gf.Vec3d:
        """The middle of a still part, which breathing grows about, as the scene has it (whatever the
        pose now); the scene's centre without the part."""
        if key not in self._middles:
            middle = Gf.Vec3d(0.0)
            if key in self.structures:
                prim = self.stage.GetPrimAtPath(self.structures[key]["prim_path"])
                bounds = UsdGeom.BBoxCache(Usd.TimeCode.Default(), [UsdGeom.Tokens.default_]).ComputeUntransformedBound(prim)
                middle = bounds.ComputeAlignedRange().GetMidpoint()
            self._middles[key] = middle
        return self._middles[key]

    def _let_light_in(self, opened: bool) -> None:
        """The cut is the camera's near clipping, which only the camera's rays see: light still meets
        each chamber whole, so a chamber cut open is black inside. While cut open, the heart's and
        vessels' parts cast no shadows, letting the lights reach inside them and the blood cells there."""
        if opened == self._opened:
            return
        self._opened = opened
        stage = self.stage
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for structure in self.structures.values():
                if structure["group"] not in ("Heart", "Vessels"):
                    continue
                prim = stage.GetPrimAtPath(structure["prim_path"])
                if opened:
                    UsdGeom.PrimvarsAPI(prim).CreatePrimvar("doNotCastShadows", Sdf.ValueTypeNames.Bool).Set(True)
                elif prim.GetAttribute("primvars:doNotCastShadows"):
                    prim.GetAttribute("primvars:doNotCastShadows").Clear()  # the scene's own setting again

    def vertical_fov(self) -> float:
        """The perspective camera's vertical field of view, in degrees."""
        camera = UsdGeom.Camera(self.stage.GetPrimAtPath(PERSPECTIVE_CAMERA))
        height = _picture_height(camera, get_active_viewport())
        return math.degrees(2 * math.atan(height / (2 * camera.GetFocalLengthAttr().Get())))

    def set_explode(self, amount: float) -> None:
        """Pull the heart's parts apart along the directions from its centre; 0 is whole."""
        self.explode = amount
        stage = self.stage
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for key, direction in self._directions.items():
                prim = stage.GetPrimAtPath(self.structures[key]["prim_path"])
                prim.CreateAttribute("xformOp:translate:explode", Sdf.ValueTypeNames.Double3).Set(direction * amount * EXPLODE_MM)
                UsdGeom.Xformable(prim).GetXformOpOrderAttr().Set(["xformOp:translate:explode"])
        if SURFACE_KEY in self.structures:
            self.focus(self.focused, frame=False)  # the outer surface fades as the parts separate

    def set_group_visible(self, group: str, visible: bool) -> None:
        for key, structure in self.structures.items():
            if structure["group"] == group and self.is_visible(key) != visible:
                self.set_visible(key, visible)

    def set_beat(self, playing: bool, moment: float, bpm: float) -> None:
        """Beat at `bpm`, or hold `moment` (in phases) while paused."""
        if not (self.summary and self.summary.get("phases", 1) > 1):
            return
        timeline = omni.timeline.get_timeline_interface()
        rate = self.summary["phases"] * bpm / 60
        if abs(timeline.get_time_codes_per_second() - rate) > 1e-3:
            timeline.set_time_codes_per_second(rate)
        if self._squeeze:
            self._match_session_rate()
        if playing:
            if not timeline.is_playing():
                timeline.set_current_time(moment / rate)
                timeline.play()
        else:
            if timeline.is_playing():
                timeline.pause()
            timeline.set_current_time(moment / rate)

    def set_squeeze(self, squeeze: dict, rest: float, infarct: dict | None = None) -> None:
        """How far each moving part goes through the scan's own beat, 1 as scanned (the default):
        a part squeezing weakly stays near its shape at moment `rest`. With `infarct` ({origin,
        toward, angle}: a wedge of the main pump's wall out from its middle, scene mm and radians),
        a heart attack's starved patch does not move at all, fading into the moving wall around it
        as on the page. The page shows heart conditions
        this way. Each such part gets a beat of its own, time-sampled on the session layer over the
        scene's, so the timeline plays it as smoothly as the scanned one: blending two squeezed
        moments is squeezing the blend."""
        stage = self.stage
        if not stage or not self.summary:
            return
        rest = int(round(rest))
        patch = (tuple(map(float, infarct["origin"])), tuple(map(float, infarct["toward"])), float(infarct["angle"])) if infarct else None
        wanted = {}
        for key in self.structures:
            if self._moments_of(key) is None:
                continue
            amount = round(float(squeeze.get(key, 1.0)), 3)
            starved = patch if key in INFARCT_PARTS else None
            if abs(amount - 1) > 1e-3 or starved:
                wanted[key] = (amount, starved)
        moved = set(self._squeeze) if rest != self._rest else set()  # squeezed parts resting elsewhere now
        self._rest = rest
        phases = self.summary["phases"]
        if wanted:
            self._match_session_rate()
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for key in set(self._squeeze) | set(wanted):
                if key not in moved and self._squeeze.get(key) == wanted.get(key):
                    continue
                mesh = UsdGeom.Mesh(stage.GetPrimAtPath(self.structures[key]["prim_path"]))
                points_attr, normals_attr = mesh.GetPointsAttr(), mesh.GetNormalsAttr()
                points_attr.Clear()  # back to the scan's own beat, unless squeezed anew below
                normals_attr.Clear()
                starved_attr = mesh.GetPrim().GetAttribute("primvars:infarct")
                if starved_attr:
                    starved_attr.Clear()  # healthy again, unless starved anew below
                if key not in wanted:
                    continue
                amount, starved = wanted[key]
                points, normals = self._moments[key]
                shapes = points[rest] + amount * (points - points[rest])
                facings = normals[rest] + amount * (normals - normals[rest])
                if starved:
                    # The patch does not squeeze in from its shape at the fullest moment (`rest`), though
                    # the wall around still pulls it along, as on the page: a wedge of the wall out from
                    # the main pump's middle, through every layer, fully starved within 55% of its half-angle.
                    origin, toward, edge = starved
                    out = points[rest] - np.asarray(origin, dtype=np.float32)
                    out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)
                    toward = np.asarray(toward, dtype=np.float32) / max(np.linalg.norm(toward), 1e-6)
                    across = np.arccos(np.clip(out @ toward, -1, 1))
                    still = 1 - np.clip((across - 0.55 * edge) / (0.45 * edge), 0, 1)
                    still = (still * still * (3 - 2 * still))[None, :, None]
                    squeezing = np.sum((shapes - points[rest][None]) * out[None], axis=2, keepdims=True)
                    shapes = shapes - still * squeezing * out[None]
                    # Dark and bluish where starved, by MedVerseTissue.mdl, as on the page.
                    UsdGeom.PrimvarsAPI(mesh).CreatePrimvar("infarct", Sdf.ValueTypeNames.FloatArray, UsdGeom.Tokens.vertex).Set(
                        Vt.FloatArray.FromNumpy(np.ascontiguousarray(still.reshape(-1), dtype=np.float32))
                    )
                facings /= np.maximum(np.linalg.norm(facings, axis=2, keepdims=True), 1e-6)

                def sample(phase: int, points_attr=points_attr, normals_attr=normals_attr, shapes=shapes, facings=facings):
                    time = Usd.TimeCode(phase)  # the closing sample repeats the first, as in the scene
                    points_attr.Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(shapes[phase % phases])), time)
                    normals_attr.Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(facings[phase % phases])), time)

                sample(0)  # makes the session layer's attributes; the rest only add samples, in one change
                with Sdf.ChangeBlock():
                    for phase in range(1, phases + 1):
                        sample(phase)
        if not wanted:
            stage.GetSessionLayer().ClearTimeCodesPerSecond()
        self._squeeze = wanted

    def _match_session_rate(self) -> None:
        """Time samples on the session layer play at the session layer's rate of time codes, against
        the scene's: keep it the scene's, which the timeline sets for the heart rate (set_beat)."""
        session, root = self.stage.GetSessionLayer(), self.stage.GetRootLayer()
        if session.timeCodesPerSecond != root.timeCodesPerSecond or not session.HasTimeCodesPerSecond():
            session.timeCodesPerSecond = root.timeCodesPerSecond

    def set_cells(self, cells: dict | None) -> None:
        """The page's red blood cells, path traced inside the heart: where each is (`at`, scene
        millimetres, flat), whether it is oxygen-rich (`rich`, a "0"/"1" string), their radius
        (`size`, mm), how long they have tumbled (`clock`, s) and whether the first is the one a ride
        follows (`lead`). None hides them. Instances of one cell, on the session layer."""
        stage = self.stage
        if not stage:
            return
        instancer = UsdGeom.PointInstancer(stage.GetPrimAtPath(CELLS_PATH))
        if not cells:
            if instancer:
                with Usd.EditContext(stage, stage.GetSessionLayer()):
                    instancer.MakeInvisible()
            return
        at = np.asarray(cells.get("at") or [], dtype=np.float32).reshape(-1, 3)
        count = len(at)
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            if not instancer:
                instancer = self._make_cells(stage)
            look = "color" if self.look in ("color", "oxygen-teaching") else "real"
            if look != self._cells_look:
                for index, color in enumerate(CELL_COLORS[look]):
                    for shader, name in ((f"{CELLS_PATH}/Looks/Cell{index}/OmniSurface", "diffuse_reflection_color"), (f"{CELLS_PATH}/Looks/Cell{index}/Surface", "diffuseColor")):
                        UsdShade.Shader.Get(stage, shader).CreateInput(name, Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
                    UsdShade.Shader.Get(stage, f"{CELLS_PATH}/Looks/Cell{index}/OmniSurface").CreateInput(
                        "subsurface_transmission_color", Sdf.ValueTypeNames.Color3f
                    ).Set(Gf.Vec3f(*(min(1.0, 2.2 * c) for c in color)))
                self._cells_look = look
            if len(self._tumbles) < count:
                self._tumbles = _tumbles(count + 1)
            clock = float(cells.get("clock", 0.0))
            orientations = []
            for axis, speed, start in self._tumbles[:count]:
                half = (start + clock * speed) / 2
                imaginary = axis * math.sin(half)
                orientations.append(Gf.Quath(math.cos(half), Gf.Vec3h(*map(float, imaginary))))
            size = float(cells.get("size", 3.6))
            scales = np.full((count, 3), size, dtype=np.float32)
            if cells.get("lead") and count:
                scales[0] *= CELL_LEAD
            rich = str(cells.get("rich", ""))
            kinds = np.array([1 if rich[i : i + 1] == "1" else 0 for i in range(count)], dtype=np.int32)
            instancer.GetPositionsAttr().Set(Vt.Vec3fArray.FromNumpy(at))
            instancer.GetOrientationsAttr().Set(Vt.QuathArray(orientations))
            instancer.GetScalesAttr().Set(Vt.Vec3fArray.FromNumpy(scales))
            instancer.GetProtoIndicesAttr().Set(Vt.IntArray.FromNumpy(kinds))
            instancer.MakeVisible()

    def _make_cells(self, stage: Usd.Stage) -> UsdGeom.PointInstancer:
        """The instancer, with an oxygen-poor and an oxygen-rich cell: OmniSurface blood with light
        scattering in it under a thin wet coat, and a UsdPreviewSurface beside it."""
        instancer = UsdGeom.PointInstancer.Define(stage, CELLS_PATH)
        points, normals, faces = _red_cell()
        for index in range(2):
            mesh = UsdGeom.Mesh.Define(stage, f"{CELLS_PATH}/Prototypes/Cell{index}")
            mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
            mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(points))
            mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(normals))
            mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
            mesh.CreateFaceVertexCountsAttr(Vt.IntArray.FromNumpy(np.full(len(faces), 3, dtype=np.int32)))
            mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(faces.ravel()))
            mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*map(float, points.min(0))), Gf.Vec3f(*map(float, points.max(0)))]))
            path = f"{CELLS_PATH}/Looks/Cell{index}"
            material = UsdShade.Material.Define(stage, path)
            preview = UsdShade.Shader.Define(stage, f"{path}/Surface")
            preview.CreateIdAttr("UsdPreviewSurface")
            preview.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(0.32)
            preview.CreateInput("clearcoat", Sdf.ValueTypeNames.Float).Set(0.6)
            material.CreateSurfaceOutput().ConnectToSource(preview.ConnectableAPI(), "surface")
            rtx = UsdShade.Shader.Define(stage, f"{path}/OmniSurface")
            rtx.SetSourceAsset(Sdf.AssetPath("OmniSurface.mdl"), "mdl")
            rtx.SetSourceAssetSubIdentifier("OmniSurface", "mdl")
            for name, kind, value in (
                ("specular_reflection_roughness", Sdf.ValueTypeNames.Float, 0.3),
                ("coat_weight", Sdf.ValueTypeNames.Float, 0.5),
                ("coat_roughness", Sdf.ValueTypeNames.Float, 0.1),
                ("subsurface_weight", Sdf.ValueTypeNames.Float, 0.45),
                ("subsurface_scale", Sdf.ValueTypeNames.Float, 0.5),
            ):
                rtx.CreateInput(name, kind).Set(value)
            material.CreateSurfaceOutput("mdl").ConnectToSource(rtx.ConnectableAPI(), "out")
            UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(material)
        instancer.CreatePrototypesRel().SetTargets([Sdf.Path(f"{CELLS_PATH}/Prototypes/Cell{index}") for index in range(2)])
        self._cells_look = None
        return instancer

    def set_coronary(self, coronary: dict | None) -> None:
        """The page's front coronary artery, path traced on the heart: its tube (`at`, a grid of
        `segments` + 1 rings of `sides` + 1 points, scene mm, as three.js's TubeGeometry lays them),
        and in a heart attack the clot (`clot` where, `along` the artery, `size` mm) and the stent
        (`stent`, its radius, 0 for none). None hides them."""
        stage = self.stage
        if not stage:
            return
        root = stage.GetPrimAtPath(CORONARY_PATH)
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            if not coronary:
                if root:
                    UsdGeom.Imageable(root).MakeInvisible()
                return
            segments, sides = int(coronary.get("segments", 48)), int(coronary.get("sides", 8))
            at = np.asarray(coronary.get("at") or [], dtype=np.float32).reshape(-1, 3)
            if len(at) != (segments + 1) * (sides + 1):
                return
            artery = UsdGeom.Mesh(stage.GetPrimAtPath(f"{CORONARY_PATH}/Artery"))
            if not root or artery.GetFaceVertexCountsAttr().Get() is None or len(artery.GetFaceVertexCountsAttr().Get()) != segments * sides:
                self._make_coronary(stage, segments, sides)
                artery = UsdGeom.Mesh(stage.GetPrimAtPath(f"{CORONARY_PATH}/Artery"))
            artery.GetPointsAttr().Set(Vt.Vec3fArray.FromNumpy(at))
            artery.GetExtentAttr().Set(Vt.Vec3fArray([Gf.Vec3f(*map(float, at.min(0))), Gf.Vec3f(*map(float, at.max(0)))]))
            clot = coronary.get("clot")
            along = Gf.Vec3d(*map(float, coronary.get("along") or (0, 0, 1)))
            size = float(coronary.get("size") or 0.0)
            self._pose_coronary("Clot", clot if size > 0.01 else None, along, (1.25 * size, 2.2 * size, 1.25 * size))
            stent = float(coronary.get("stent") or 0.0)
            self._pose_coronary("Stent", clot if stent > 0 else None, along, (stent, 1.0, stent))
            UsdGeom.Imageable(stage.GetPrimAtPath(CORONARY_PATH)).MakeVisible()

    def _pose_coronary(self, name: str, at, along: Gf.Vec3d, scale) -> None:
        """Under the session layer's edit target: place the clot or stent, its axis along the artery."""
        prim = self.stage.GetPrimAtPath(f"{CORONARY_PATH}/{name}")
        if not at:
            UsdGeom.Imageable(prim).MakeInvisible()
            return
        translate, orient, size = UsdGeom.Xformable(prim).GetOrderedXformOps()
        translate.Set(Gf.Vec3d(*map(float, at)))
        orient.Set(Gf.Quatf(Gf.Rotation(Gf.Vec3d(0, 1, 0), along.GetNormalized()).GetQuat()))
        size.Set(Gf.Vec3f(*map(float, scale)))
        UsdGeom.Imageable(prim).MakeVisible()

    def _make_coronary(self, stage: Usd.Stage, segments: int, sides: int) -> None:
        """The artery's tube (quads between its rings, smoothed by subdivision), a clot (a sphere)
        and a stent (an open cylinder), each with OmniSurface and a UsdPreviewSurface beside it."""
        UsdGeom.Xform.Define(stage, CORONARY_PATH)
        artery = UsdGeom.Mesh.Define(stage, f"{CORONARY_PATH}/Artery")
        artery.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.catmullClark)
        artery.CreateDoubleSidedAttr(True)
        ring = sides + 1
        quads = [(j * ring + i, (j + 1) * ring + i, (j + 1) * ring + i + 1, j * ring + i + 1) for j in range(segments) for i in range(sides)]
        artery.CreateFaceVertexCountsAttr(Vt.IntArray([4] * len(quads)))
        artery.CreateFaceVertexIndicesAttr(Vt.IntArray([index for quad in quads for index in quad]))
        artery.CreatePointsAttr(Vt.Vec3fArray((segments + 1) * ring))
        artery.CreateExtentAttr()
        clot = UsdGeom.Sphere.Define(stage, f"{CORONARY_PATH}/Clot")
        clot.CreateRadiusAttr(1.0)
        stent = UsdGeom.Cylinder.Define(stage, f"{CORONARY_PATH}/Stent")
        stent.CreateAxisAttr(UsdGeom.Tokens.y)
        stent.CreateRadiusAttr(1.0)
        stent.CreateHeightAttr(9.0)
        for name in ("Clot", "Stent"):
            xformable = UsdGeom.Xformable(stage.GetPrimAtPath(f"{CORONARY_PATH}/{name}"))
            xformable.ClearXformOpOrder()
            xformable.AddTranslateOp()
            xformable.AddOrientOp()
            xformable.AddScaleOp()
            UsdGeom.Imageable(xformable.GetPrim()).MakeInvisible()
        for name, (color, roughness, metal) in CORONARY_LOOKS.items():
            path = f"{CORONARY_PATH}/Looks/{name}"
            material = UsdShade.Material.Define(stage, path)
            preview = UsdShade.Shader.Define(stage, f"{path}/Surface")
            preview.CreateIdAttr("UsdPreviewSurface")
            preview.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
            preview.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(roughness)
            preview.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(metal)
            material.CreateSurfaceOutput().ConnectToSource(preview.ConnectableAPI(), "surface")
            rtx = UsdShade.Shader.Define(stage, f"{path}/OmniSurface")
            rtx.SetSourceAsset(Sdf.AssetPath("OmniSurface.mdl"), "mdl")
            rtx.SetSourceAssetSubIdentifier("OmniSurface", "mdl")
            rtx.CreateInput("diffuse_reflection_color", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
            rtx.CreateInput("specular_reflection_roughness", Sdf.ValueTypeNames.Float).Set(roughness)
            rtx.CreateInput("metalness", Sdf.ValueTypeNames.Float).Set(metal)
            if name == "Artery":
                rtx.CreateInput("coat_weight", Sdf.ValueTypeNames.Float).Set(0.6)
                rtx.CreateInput("subsurface_weight", Sdf.ValueTypeNames.Float).Set(0.35)
            material.CreateSurfaceOutput("mdl").ConnectToSource(rtx.ConnectableAPI(), "out")
            UsdShade.MaterialBindingAPI.Apply(stage.GetPrimAtPath(f"{CORONARY_PATH}/{name}")).Bind(material)

    def set_instruments(self, instruments: dict | None) -> None:
        """An operation's instruments from the page, path traced there too: its tubes (`tubes`: the
        guide wire, the pacemaker's leads, the ablation catheter, and X-ray dye glowing down the
        artery, each `at` a grid as three.js's TubeGeometry lays it, `segments` + 1 rings of `sides`
        + 1 points, scene mm), the pacemaker (`pacemaker`, where it sits), the balloon and its stent
        while inflating (`sleeve`: `at`, `along` the artery, `radius`), the scars (`scars`, flat
        x, y, z) and atrial fibrillation's stray sparks (`sparks`, x, y, z and radius each). None
        hides them."""
        stage = self.stage
        if not stage:
            return
        root = stage.GetPrimAtPath(INSTRUMENTS_PATH)
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            if not instruments:
                if root:
                    UsdGeom.Imageable(root).MakeInvisible()
                self._see_into_artery(False)
                return
            if not root or root.GetCustomDataByKey("made") != INSTRUMENTS_MADE:
                if root:
                    stage.RemovePrim(INSTRUMENTS_PATH)
                self._make_instruments(stage)
            shown = set()
            for tube in instruments.get("tubes") or []:
                name = tube.get("name")
                segments, sides = int(tube.get("segments", 0)), int(tube.get("sides", 0))
                at = np.asarray(tube.get("at") or [], dtype=np.float32).reshape(-1, 3)
                if name not in TUBE_LOOKS or segments < 1 or len(at) != (segments + 1) * (sides + 1):
                    continue
                mesh = self._tube(stage, f"{INSTRUMENTS_PATH}/{name[0].upper()}{name[1:]}", segments, sides, TUBE_LOOKS[name])
                mesh.GetPointsAttr().Set(Vt.Vec3fArray.FromNumpy(at))
                mesh.GetExtentAttr().Set(Vt.Vec3fArray([Gf.Vec3f(*map(float, at.min(0))), Gf.Vec3f(*map(float, at.max(0)))]))
                UsdGeom.Imageable(mesh.GetPrim()).MakeVisible()
                shown.add(name)
            for name in TUBE_LOOKS:
                prim = stage.GetPrimAtPath(f"{INSTRUMENTS_PATH}/{name[0].upper()}{name[1:]}")
                if prim and name not in shown:
                    UsdGeom.Imageable(prim).MakeInvisible()
            self._place("Pacemaker", instruments.get("pacemaker"))
            sleeve = instruments.get("sleeve") or {}
            along, radius = Gf.Vec3d(*map(float, sleeve.get("along") or (0, 1, 0))), float(sleeve.get("radius") or 1.0)
            self._place("Balloon", sleeve.get("at"), along, (radius, 1.0, radius))
            self._place("Sleeve", sleeve.get("at"), along, (radius + 0.15, 1.0, radius + 0.15))
            scars = np.asarray(instruments.get("scars") or [], dtype=np.float64).reshape(-1, 3)
            for index in range(MOST_SCARS):
                self._place(f"Scar{index}", scars[index].tolist() if index < len(scars) else None)
            # With a wire, balloon or dye in the artery, its wall turns see-through, to show them.
            self._see_into_artery(bool(shown & {"wire", "dye"}) or bool(sleeve.get("at")))
            sparks = np.asarray(instruments.get("sparks") or [], dtype=np.float32).reshape(-1, 4)
            instancer = UsdGeom.PointInstancer(stage.GetPrimAtPath(f"{INSTRUMENTS_PATH}/Sparks"))
            instancer.GetPositionsAttr().Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(sparks[:, :3])))
            instancer.GetScalesAttr().Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(np.repeat(sparks[:, 3:4], 3, axis=1))))
            instancer.GetProtoIndicesAttr().Set(Vt.IntArray([0] * len(sparks)))
            UsdGeom.Imageable(stage.GetPrimAtPath(INSTRUMENTS_PATH)).MakeVisible()

    def _see_into_artery(self, see: bool) -> None:
        """Under the session layer's edit target: the coronary artery's wall see-through, or solid again."""
        if see == self._artery_open:
            return
        rtx = UsdShade.Shader.Get(self.stage, f"{CORONARY_PATH}/Looks/Artery/OmniSurface")
        if not rtx:
            return
        self._artery_open = see
        rtx.CreateInput("enable_opacity", Sdf.ValueTypeNames.Bool).Set(see)
        rtx.CreateInput("geometry_opacity", Sdf.ValueTypeNames.Float).Set(0.5 if see else 1.0)

    def _place(self, name: str, at, along: Gf.Vec3d | None = None, scale=(1.0, 1.0, 1.0)) -> None:
        """Under the session layer's edit target: put an instrument where the page has it, its axis
        along `along`; or hide it, with no place."""
        prim = self.stage.GetPrimAtPath(f"{INSTRUMENTS_PATH}/{name}")
        if not at:
            UsdGeom.Imageable(prim).MakeInvisible()
            return
        translate, orient, size = UsdGeom.Xformable(prim).GetOrderedXformOps()
        translate.Set(Gf.Vec3d(*map(float, at)))
        if along is not None:
            orient.Set(Gf.Quatf(Gf.Rotation(Gf.Vec3d(0, 1, 0), along.GetNormalized()).GetQuat()))
        size.Set(Gf.Vec3f(*map(float, scale)))
        UsdGeom.Imageable(prim).MakeVisible()

    def _tube(self, stage: Usd.Stage, path: str, segments: int, sides: int, look: str) -> UsdGeom.Mesh:
        """An instrument's tube with this many rings and sides (quads between its rings), made anew
        when the page's tube has grown more rings."""
        mesh = UsdGeom.Mesh(stage.GetPrimAtPath(path))
        counts = mesh.GetFaceVertexCountsAttr().Get() if mesh else None
        if counts is not None and len(counts) == segments * sides:
            return mesh
        mesh = UsdGeom.Mesh.Define(stage, path)
        mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.catmullClark)
        mesh.CreateDoubleSidedAttr(True)
        ring = sides + 1
        quads = [(j * ring + i, (j + 1) * ring + i, (j + 1) * ring + i + 1, j * ring + i + 1) for j in range(segments) for i in range(sides)]
        mesh.CreateFaceVertexCountsAttr(Vt.IntArray([4] * len(quads)))
        mesh.CreateFaceVertexIndicesAttr(Vt.IntArray([index for quad in quads for index in quad]))
        mesh.CreatePointsAttr(Vt.Vec3fArray((segments + 1) * ring))
        mesh.CreateExtentAttr()
        UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(UsdShade.Material.Get(stage, f"{INSTRUMENTS_PATH}/Looks/{look}"))
        return mesh

    def _make_instruments(self, stage: Usd.Stage) -> None:
        """The instruments' looks (OmniSurface, with a UsdPreviewSurface beside each) and the shapes
        the page places: the pacemaker (a titanium disc and its clear header), the balloon and its
        stent, the scars, and the sparks (an instancer of glowing spheres)."""
        UsdGeom.Xform.Define(stage, INSTRUMENTS_PATH).GetPrim().SetCustomDataByKey("made", INSTRUMENTS_MADE)
        for name, (color, roughness, metal, glow, clear) in INSTRUMENT_LOOKS.items():
            path = f"{INSTRUMENTS_PATH}/Looks/{name}"
            material = UsdShade.Material.Define(stage, path)
            preview = UsdShade.Shader.Define(stage, f"{path}/Surface")
            preview.CreateIdAttr("UsdPreviewSurface")
            preview.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
            preview.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(roughness)
            preview.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(metal)
            material.CreateSurfaceOutput().ConnectToSource(preview.ConnectableAPI(), "surface")
            rtx = UsdShade.Shader.Define(stage, f"{path}/OmniSurface")
            rtx.SetSourceAsset(Sdf.AssetPath("OmniSurface.mdl"), "mdl")
            rtx.SetSourceAssetSubIdentifier("OmniSurface", "mdl")
            rtx.CreateInput("diffuse_reflection_color", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
            rtx.CreateInput("specular_reflection_roughness", Sdf.ValueTypeNames.Float).Set(roughness)
            rtx.CreateInput("metalness", Sdf.ValueTypeNames.Float).Set(metal)
            if glow:
                rtx.CreateInput("emission_weight", Sdf.ValueTypeNames.Float).Set(1.0)
                rtx.CreateInput("emission_color", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
                rtx.CreateInput("emission_intensity", Sdf.ValueTypeNames.Float).Set(glow)
            if clear:
                rtx.CreateInput("enable_specular_transmission", Sdf.ValueTypeNames.Bool).Set(True)
                rtx.CreateInput("specular_transmission_weight", Sdf.ValueTypeNames.Float).Set(0.85)
                rtx.CreateInput("thin_walled", Sdf.ValueTypeNames.Bool).Set(True)
            material.CreateSurfaceOutput("mdl").ConnectToSource(rtx.ConnectableAPI(), "out")

        def placed(prim: Usd.Prim, look: str) -> Usd.Prim:
            xformable = UsdGeom.Xformable(prim)
            xformable.ClearXformOpOrder()
            xformable.AddTranslateOp()
            xformable.AddOrientOp()
            xformable.AddScaleOp()
            UsdShade.MaterialBindingAPI.Apply(prim).Bind(UsdShade.Material.Get(stage, f"{INSTRUMENTS_PATH}/Looks/{look}"))
            UsdGeom.Imageable(prim).MakeInvisible()
            return prim

        # The pacemaker: a disc about 4 cm across, its face to the front, its header on top.
        pacemaker = placed(UsdGeom.Xform.Define(stage, f"{INSTRUMENTS_PATH}/Pacemaker").GetPrim(), "Titanium")
        _pebble(stage, f"{INSTRUMENTS_PATH}/Pacemaker/Body", (17.0, 3.2, 19.0))
        header = UsdGeom.Cube.Define(stage, f"{INSTRUMENTS_PATH}/Pacemaker/Header")
        header.CreateSizeAttr(1.0)
        header.AddTranslateOp().Set(Gf.Vec3d(0.0, 0.0, 21.0))
        header.AddScaleOp().Set(Gf.Vec3f(16.0, 5.0, 8.0))
        UsdShade.MaterialBindingAPI.Apply(header.GetPrim()).Bind(UsdShade.Material.Get(stage, f"{INSTRUMENTS_PATH}/Looks/Header"))
        UsdGeom.Imageable(pacemaker).MakeInvisible()
        balloon = UsdGeom.Capsule.Define(stage, f"{INSTRUMENTS_PATH}/Balloon")
        balloon.CreateAxisAttr(UsdGeom.Tokens.y)
        balloon.CreateRadiusAttr(1.0)
        balloon.CreateHeightAttr(7.0)
        placed(balloon.GetPrim(), "Balloon")
        sleeve = UsdGeom.Cylinder.Define(stage, f"{INSTRUMENTS_PATH}/Sleeve")
        sleeve.CreateAxisAttr(UsdGeom.Tokens.y)
        sleeve.CreateRadiusAttr(1.0)
        sleeve.CreateHeightAttr(9.0)
        placed(sleeve.GetPrim(), "Metal")
        for index in range(MOST_SCARS):
            scar = UsdGeom.Sphere.Define(stage, f"{INSTRUMENTS_PATH}/Scar{index}")
            scar.CreateRadiusAttr(1.8)
            placed(scar.GetPrim(), "Scar")
        sparks = UsdGeom.PointInstancer.Define(stage, f"{INSTRUMENTS_PATH}/Sparks")
        spark = UsdGeom.Sphere.Define(stage, f"{INSTRUMENTS_PATH}/Sparks/Prototypes/Spark")
        spark.CreateRadiusAttr(1.0)
        UsdShade.MaterialBindingAPI.Apply(spark.GetPrim()).Bind(UsdShade.Material.Get(stage, f"{INSTRUMENTS_PATH}/Looks/Spark"))
        sparks.CreatePrototypesRel().SetTargets([spark.GetPath()])
        sparks.CreatePositionsAttr(Vt.Vec3fArray())
        sparks.CreateScalesAttr(Vt.Vec3fArray())
        sparks.CreateProtoIndicesAttr(Vt.IntArray())

    def _moments_of(self, key: str) -> tuple[np.ndarray, np.ndarray] | None:
        """A moving part's points and normals at each scanned moment, read once per scene from the
        scene's own file, under any beat set_squeeze put over it."""
        if key not in self._moments:
            layer = self.stage.GetRootLayer()
            mesh = UsdGeom.Mesh(self.stage.GetPrimAtPath(self.structures[key]["prim_path"]))
            paths = (mesh.GetPointsAttr().GetPath(), mesh.GetNormalsAttr().GetPath())
            phases = self.summary.get("phases", 1)
            if phases < 2 or any(layer.GetNumTimeSamplesForPath(path) < phases for path in paths):
                self._moments[key] = None
            else:
                points, normals = (
                    np.stack([np.asarray(layer.QueryTimeSample(path, phase), dtype=np.float32) for phase in range(phases)])
                    for path in paths
                )
                self._moments[key] = (points, normals)
        return self._moments[key]

    def set_light(self, degrees: float) -> None:
        """Swings the showcase's key and rim lights around the body's long axis, `degrees` from where
        the scene puts them: ray-traced shadows and the glow through thin tissue move with them. The
        dome's soft fill dims as they swing, so the moving light reads."""
        stage = self.stage
        if not stage:
            return
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            fill = 1 - (1 - SWUNG_FILL) * min(1.0, abs(degrees) / 90)
            for prim in stage.Traverse():
                if prim.IsA(UsdLux.DomeLight):
                    intensity = UsdLux.DomeLight(prim).GetIntensityAttr()
                    own = self._fill.setdefault(str(prim.GetPath()), intensity.Get() or 0.0)
                    intensity.Set(own * fill)
            for path in SWUNG_LIGHTS:
                prim = stage.GetPrimAtPath(path)
                if not prim:
                    continue
                swing = prim.GetAttribute("xformOp:rotateZ:swing")
                if not swing:
                    light = UsdGeom.Xformable(prim)
                    ops = light.GetOrderedXformOps()
                    swing = light.AddRotateZOp(opSuffix="swing")
                    light.SetXformOpOrder([swing, *ops])  # first: turns the light as placed, about the scene's up axis
                swing.Set(float(degrees))

    def set_backdrop(self, dome_visible: bool) -> None:
        """Whether the camera sees the dome light as the background; it lights the anatomy either way."""
        stage = self.stage
        if not stage:
            return
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            for prim in stage.Traverse():
                if prim.IsA(UsdLux.DomeLight):
                    prim.CreateAttribute("visibleInPrimaryRay", Sdf.ValueTypeNames.Bool).Set(dome_visible)

    def set_cinematic(self, on: bool) -> None:
        """Path tracing with a shallow depth of field, focused at the view's target; off is real-time RTX."""
        self.set_photoreal(on)
        stage = self.stage
        if stage:
            camera = UsdGeom.Camera(stage.GetPrimAtPath(PERSPECTIVE_CAMERA))
            with Usd.EditContext(stage, stage.GetSessionLayer()):
                camera.GetFStopAttr().Set(CINEMATIC_FSTOP if on else 0.0)

    def set_focus(self, distance: float | None) -> None:
        """Focus a path-traced still's lens `distance` millimetres from the camera, opened wider so
        the rest falls away; None focuses it on the view's target again, as set_view does."""
        stage = self.stage
        if not stage:
            return
        camera = UsdGeom.Camera(stage.GetPrimAtPath(PERSPECTIVE_CAMERA))
        with Usd.EditContext(stage, stage.GetSessionLayer()):
            if distance:
                camera.GetFocusDistanceAttr().Set(float(distance))
            camera.GetFStopAttr().Set(FOCUSED_FSTOP if distance else CINEMATIC_FSTOP)


def _pebble(stage: Usd.Stage, path: str, radii: tuple[float, float, float]) -> UsdGeom.Mesh:
    """A smooth, flattened ellipsoid of these radii (x, y, z, mm): a pacemaker's rounded body,
    its face to the front (y). A mesh with smooth normals, which RTX shows rounder than an implicit shape."""
    around, down = 48, 24
    points, normals = [], []
    for j in range(down + 1):
        v = math.pi * j / down
        for i in range(around):
            u = 2 * math.pi * i / around
            unit = (math.sin(v) * math.cos(u), math.sin(v) * math.sin(u), math.cos(v))
            points.append(Gf.Vec3f(*(radii[k] * unit[k] for k in range(3))))
            normals.append(Gf.Vec3f(*(unit[k] / radii[k] for k in range(3))).GetNormalized())
    quads = [(j * around + i, (j + 1) * around + i, (j + 1) * around + (i + 1) % around, j * around + (i + 1) % around) for j in range(down) for i in range(around)]
    mesh = UsdGeom.Mesh.Define(stage, path)
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    mesh.CreatePointsAttr(Vt.Vec3fArray(points))
    mesh.CreateNormalsAttr(Vt.Vec3fArray(normals))
    mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
    mesh.CreateFaceVertexCountsAttr(Vt.IntArray([4] * len(quads)))
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray([index for quad in quads for index in quad]))
    mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*(-r for r in radii)), Gf.Vec3f(*radii)]))
    return mesh
