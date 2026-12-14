"""The RTX showcase scene for NVIDIA Omniverse.

The presentation's detailed anatomy as USD. Each moving part is one mesh whose points are
time-sampled at every moment of the beat, with the same vertices throughout, so Kit blends
smoothly between the scanned moments rather than flipping between them. Tissue is OmniSurface
(through MedVerseTissue.mdl, written beside the scene, which adds the page's mottling, fine bumps
and the fat in the heart's grooves, from the "rest" and "openness" primvars), lit by a key, rim
and dome light rig: subsurface scattering under a wet coat, for RTX path tracing. Prim and material paths follow backend.scene, so the MedVerse extension drives this
scene as it does the segmentation's, and a UsdPreviewSurface stays beside each OmniSurface for
renderers without MDL.
"""

from pathlib import Path
import shutil

import numpy as np
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade, Vt

from .anatomy import STRUCTURES
from .glb import Part
from .scene import CAMERA_PATH, _prim_name

SURFACE_KEY = "heart_surface"
CINEMATIC_CAMERA = "/MedVerse/Cameras/Cinematic"

# Tissue in linear RGB: (color, roughness, coat, subsurface weight, opacity). Light scatters
# about 2 mm into muscle and blood, reddest deepest.
TISSUE = {
    SURFACE_KEY: ((0.20, 0.012, 0.009), 0.36, 0.9, 0.55, 1.0),
    "myocardium": ((0.30, 0.028, 0.022), 0.40, 0.7, 0.6, 1.0),
    "left_ventricle": ((0.45, 0.010, 0.014), 0.22, 1.0, 0.35, 1.0),
    "left_atrium": ((0.48, 0.016, 0.018), 0.22, 1.0, 0.35, 1.0),
    "right_ventricle": ((0.11, 0.006, 0.012), 0.22, 1.0, 0.35, 1.0),
    "right_atrium": ((0.14, 0.008, 0.016), 0.22, 1.0, 0.35, 1.0),
    "aorta": ((0.70, 0.35, 0.29), 0.42, 0.6, 0.45, 1.0),
    "pulmonary_artery": ((0.60, 0.28, 0.25), 0.42, 0.6, 0.45, 1.0),
    "inferior_vena_cava": ((0.15, 0.035, 0.07), 0.38, 0.5, 0.4, 1.0),
    "trachea": ((0.78, 0.63, 0.53), 0.58, 0.25, 0.3, 1.0),
    "esophagus": ((0.57, 0.24, 0.16), 0.48, 0.35, 0.35, 1.0),
    "lungs": ((0.77, 0.33, 0.31), 0.85, 0.0, 0.0, 0.16),
    "ribs": ((0.88, 0.81, 0.69), 0.55, 0.15, 0.2, 0.24),
    "spine": ((0.83, 0.75, 0.61), 0.58, 0.1, 0.2, 1.0),
}
SCATTER_RADIUS_MM = (2.0, 0.6, 0.35)  # red light travels furthest through tissue
# The page's tissue detail (frontend/heart-explorer/src/three/tissue.ts), for MedVerseTissue.mdl:
# (bump strength, fat in the grooves). Other parts are plain.
DETAIL = {
    SURFACE_KEY: (0.3, 1.0),
    "myocardium": (0.25, 0.0),
    "aorta": (0.18, 0.0),
    "pulmonary_artery": (0.18, 0.0),
    "inferior_vena_cava": (0.18, 0.0),
}
TISSUE_MDL = Path(__file__).parent / "mdl" / "MedVerseTissue.mdl"
SURFACE = {"key": SURFACE_KEY, "name": "Whole heart", "group": "Heart", "color": (0.55, 0.16, 0.13), "opacity": 1.0}


def _material(stage: Usd.Stage, key: str, path: str) -> UsdShade.Material:
    """OmniSurface for RTX beside a UsdPreviewSurface ("Surface") for other renderers."""
    color, roughness, coat, subsurface, opacity = TISSUE[key]
    material = UsdShade.Material.Define(stage, path)

    preview = UsdShade.Shader.Define(stage, f"{path}/Surface")
    preview.CreateIdAttr("UsdPreviewSurface")
    preview.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
    preview.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(roughness)
    preview.CreateInput("clearcoat", Sdf.ValueTypeNames.Float).Set(coat)
    preview.CreateInput("clearcoatRoughness", Sdf.ValueTypeNames.Float).Set(0.12)
    preview.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(opacity)
    preview.CreateInput("ior", Sdf.ValueTypeNames.Float).Set(1.0 if opacity < 1 else 1.5)
    preview.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.0))
    material.CreateSurfaceOutput().ConnectToSource(preview.ConnectableAPI(), "surface")

    rtx = UsdShade.Shader.Define(stage, f"{path}/OmniSurface")
    rtx.SetSourceAsset(Sdf.AssetPath(f"./{TISSUE_MDL.name}"), "mdl")
    rtx.SetSourceAssetSubIdentifier(TISSUE_MDL.stem, "mdl")
    bump, fat = DETAIL.get(key, (0.0, 0.0))
    inputs = {
        "diffuse_reflection_color": (Sdf.ValueTypeNames.Color3f, Gf.Vec3f(*color)),
        "specular_reflection_roughness": (Sdf.ValueTypeNames.Float, roughness),
        "coat_weight": (Sdf.ValueTypeNames.Float, coat),
        "coat_roughness": (Sdf.ValueTypeNames.Float, 0.12),
        "subsurface_weight": (Sdf.ValueTypeNames.Float, subsurface),
        "subsurface_transmission_color": (Sdf.ValueTypeNames.Color3f, Gf.Vec3f(*(min(1.0, 2.2 * c) for c in color))),
        "subsurface_scattering_color": (Sdf.ValueTypeNames.Color3f, Gf.Vec3f(*SCATTER_RADIUS_MM)),
        "subsurface_scale": (Sdf.ValueTypeNames.Float, 1.0),
        "enable_opacity": (Sdf.ValueTypeNames.Bool, opacity < 1),
        "geometry_opacity": (Sdf.ValueTypeNames.Float, opacity),
        "emission_weight": (Sdf.ValueTypeNames.Float, 0.0),
        "emission_color": (Sdf.ValueTypeNames.Color3f, Gf.Vec3f(0.0)),
        "emission_intensity": (Sdf.ValueTypeNames.Float, 1.0),
        "detail": (Sdf.ValueTypeNames.Float, 1.0 if key in DETAIL else 0.0),
        "bump": (Sdf.ValueTypeNames.Float, bump),
        "fat": (Sdf.ValueTypeNames.Float, fat),
    }
    for name, (kind, value) in inputs.items():
        rtx.CreateInput(name, kind).Set(value)
    material.CreateSurfaceOutput("mdl").ConnectToSource(rtx.ConnectableAPI(), "out")
    return material


def _set_points(mesh: UsdGeom.Mesh, points: np.ndarray, normals: np.ndarray, time: Usd.TimeCode) -> None:
    mesh.GetPointsAttr().Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(points, dtype=np.float32)), time)
    mesh.GetNormalsAttr().Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(normals, dtype=np.float32)), time)


def _lights_and_cameras(stage: Usd.Stage, radius: float) -> None:
    dome = UsdLux.DomeLight.Define(stage, "/MedVerse/Lights/Dome")
    dome.CreateIntensityAttr(220.0)
    dome.CreateColorAttr(Gf.Vec3f(0.85, 0.92, 1.0))
    key = UsdLux.DistantLight.Define(stage, "/MedVerse/Lights/Key")
    key.CreateIntensityAttr(1300.0)
    key.CreateAngleAttr(3.0)  # a softer edge to its shadows
    key.CreateColorAttr(Gf.Vec3f(1.0, 0.95, 0.9))
    key.AddRotateXYZOp().Set(Gf.Vec3f(-59.0, 0.0, 25.0))  # from anterior-superior, the patient's left
    rim = UsdLux.DistantLight.Define(stage, "/MedVerse/Lights/Rim")
    rim.CreateIntensityAttr(900.0)
    rim.CreateAngleAttr(4.0)
    rim.CreateColorAttr(Gf.Vec3f(0.8, 0.9, 1.0))
    rim.AddRotateXYZOp().Set(Gf.Vec3f(62.0, 0.0, -25.0))  # from behind and above: a bright edge

    anterior = UsdGeom.Camera.Define(stage, CAMERA_PATH)
    anterior.CreateFocalLengthAttr(35.0)
    anterior.CreateClippingRangeAttr(Gf.Vec2f(1.0, 100_000.0))
    distance = 3.6 * radius
    anterior.AddTransformOp().Set(Gf.Matrix4d((-1, 0, 0, 0), (0, 0, 1, 0), (0, 1, 0, 0), (0, distance, 0, 1)))

    # A long lens with a shallow depth of field, focused on the heart: the path tracer blurs the rest.
    cinematic = UsdGeom.Camera.Define(stage, CINEMATIC_CAMERA)
    cinematic.CreateFocalLengthAttr(85.0)
    cinematic.CreateFStopAttr(2.8)
    cinematic.CreateClippingRangeAttr(Gf.Vec2f(1.0, 100_000.0))
    eye = Gf.Vec3d(-2.0 * radius, 7.5 * radius, 1.6 * radius)
    cinematic.CreateFocusDistanceAttr(float(eye.GetLength()))
    look = Gf.Matrix4d().SetLookAt(eye, Gf.Vec3d(0, 0, 0), Gf.Vec3d(0, 0, 1))
    cinematic.AddTransformOp().Set(look.GetInverse())


def write_showcase(parts: list[Part], phases: int, volumes: dict[str, float], usd_path: Path) -> dict:
    """Write the showcase scene and return its summary for the MedVerse extension: the
    structures with their prim and material paths and volumes (mL), and the cameras."""
    structures = {s.key: s for s in STRUCTURES}
    stage = Usd.Stage.CreateNew(str(usd_path))
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 0.001)
    root = UsdGeom.Xform.Define(stage, "/MedVerse")
    stage.SetDefaultPrim(root.GetPrim())
    root.GetPrim().SetCustomDataByKey("medverse:showcase", True)
    moving = phases > 1
    if moving:
        # One beat per second; the closing sample repeats the first moment, so the loop is seamless.
        stage.SetStartTimeCode(0)
        stage.SetEndTimeCode(phases)
        stage.SetTimeCodesPerSecond(phases)
    UsdGeom.Scope.Define(stage, "/MedVerse/Looks")

    summaries = []
    radius = 0.0
    for part in parts:
        if part.name not in TISSUE:
            continue
        info = structures.get(part.name)
        meta = SURFACE if info is None else {"key": info.key, "name": info.name, "group": info.group, "color": info.color, "opacity": info.opacity}
        prim_path = f"/MedVerse/Anatomy/{meta['group']}/{_prim_name(part.name)}"
        material_path = f"/MedVerse/Looks/{_prim_name(part.name)}"
        UsdGeom.Xform.Define(stage, f"/MedVerse/Anatomy/{meta['group']}")
        mesh = UsdGeom.Mesh.Define(stage, prim_path)
        mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
        mesh.CreateDoubleSidedAttr(True)
        mesh.CreateDisplayColorPrimvar().Set([Gf.Vec3f(*meta["color"])])
        mesh.CreateFaceVertexCountsAttr(Vt.IntArray.FromNumpy(np.full(len(part.faces), 3, dtype=np.int32)))
        mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(np.ascontiguousarray(part.faces, dtype=np.int32).ravel()))
        mesh.CreatePointsAttr()
        mesh.CreateNormalsAttr()
        mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
        if part.moments is not None and moving:
            points, normals = part.moments
            for phase in range(phases + 1):
                _set_points(mesh, points[phase % phases], normals[phase % phases], Usd.TimeCode(phase))
            low, high = points.reshape(-1, 3).min(0), points.reshape(-1, 3).max(0)
        else:
            _set_points(mesh, part.points, part.normals, Usd.TimeCode.Default())
            low, high = part.points.min(0), part.points.max(0)
        mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*map(float, low)), Gf.Vec3f(*map(float, high))]))
        if TISSUE[part.name][4] < 1:
            UsdGeom.PrimvarsAPI(mesh).CreatePrimvar("doNotCastShadows", Sdf.ValueTypeNames.Bool).Set(True)
        if part.name in DETAIL:
            # Where each point rests, so the tissue's pattern moves with it, and how open it lies.
            primvars = UsdGeom.PrimvarsAPI(mesh)
            rest = primvars.CreatePrimvar("rest", Sdf.ValueTypeNames.Float3Array, UsdGeom.Tokens.vertex)
            rest.Set(Vt.Vec3fArray.FromNumpy(np.ascontiguousarray(part.points, dtype=np.float32)))
            openness = part.openness if part.openness is not None else np.ones(len(part.points))
            primvars.CreatePrimvar("openness", Sdf.ValueTypeNames.FloatArray, UsdGeom.Tokens.vertex).Set(
                Vt.FloatArray.FromNumpy(np.ascontiguousarray(openness, dtype=np.float32))
            )
        UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(_material(stage, part.name, material_path))
        if meta["group"] in ("Heart", "Vessels"):
            radius = max(radius, float(np.linalg.norm(part.points, axis=1).max()))
        summaries.append({
            **meta,
            "color": list(meta["color"]),
            "prim_path": prim_path,
            "material_path": material_path,
            "volume_ml": volumes.get(part.name, 0.0),
            "triangles": int(len(part.faces)),
        })

    _lights_and_cameras(stage, radius or 100.0)
    stage.GetRootLayer().Save()
    shutil.copy2(TISSUE_MDL, usd_path.parent / TISSUE_MDL.name)
    return {"usd_path": str(usd_path), "camera_path": CAMERA_PATH, "cinematic_camera_path": CINEMATIC_CAMERA, "structures": summaries}
