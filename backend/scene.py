import os

# Kit 110 bundles USD 25.11; pin the crate version that both it and usd-core read.
os.environ.setdefault("USD_WRITE_NEW_USDC_FILES_AS_VERSION", "0.8.0")

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import SimpleITK as sitk
import trimesh
import vtk
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade, Vt
from vtk.util.numpy_support import numpy_to_vtk, vtk_to_numpy

from .anatomy import STRUCTURES, Structure

CAMERA_PATH = "/MedVerse/Cameras/Anterior"
DYNAMIC_TRIANGLES = 6_000  # per structure and phase in 4D scenes
STATIC_TRIANGLES = 25_000


@dataclass
class Mesh:
    points: np.ndarray  # (n, 3) float32 millimetres, scene space
    normals: np.ndarray  # (n, 3) float32
    faces: np.ndarray  # (m, 3) int32


def _clean_mask(mask: np.ndarray) -> np.ndarray:
    """Drop spurious islands: keep connected parts of at least 10% of the largest one."""
    components = sitk.ConnectedComponent(sitk.GetImageFromArray(mask.astype(np.uint8)))
    relabeled = sitk.GetArrayFromImage(sitk.RelabelComponent(components, sortByObjectSize=True))
    sizes = np.bincount(relabeled.ravel())[1:]
    if sizes.size == 0:
        return mask
    keep = np.flatnonzero(sizes >= max(50, 0.1 * sizes[0])) + 1
    return np.isin(relabeled, keep)


def _mesh(
    mask: np.ndarray,
    affine: np.ndarray,
    center: np.ndarray,
    max_triangles: int,
    iso: float = 0.6,
    smoothing: int = 0,
    blur: float = 0.8,
) -> Mesh | None:
    """Surface of a mask. The default iso level sits ~0.3 mm inside the label boundary:
    neighbours such as a ventricle and the myocardium would otherwise share coincident
    surfaces, which ray tracing renders as streaks. `smoothing` adds that many windowed-sinc
    iterations, which remove the voxel staircase without shrinking the surface; `blur` (voxels)
    softens the mask first, and more of it leaves less of the staircase in detailed meshes."""
    padded = np.pad(mask, 1).astype(np.float32)
    image = vtk.vtkImageData()
    image.SetDimensions(*padded.shape)
    image.GetPointData().SetScalars(numpy_to_vtk(padded.ravel(order="F"), deep=True))

    smooth = vtk.vtkImageGaussianSmooth()
    smooth.SetInputData(image)
    smooth.SetStandardDeviations(blur, blur, blur)
    surface = vtk.vtkFlyingEdges3D()
    surface.SetInputConnection(smooth.GetOutputPort())
    surface.SetValue(0, iso)
    surface.Update()
    poly = surface.GetOutput()
    if poly.GetNumberOfCells() == 0:
        return None

    if smoothing:
        smoother = vtk.vtkWindowedSincPolyDataFilter()
        smoother.SetInputData(poly)
        smoother.SetNumberOfIterations(smoothing)
        smoother.SetPassBand(0.05)
        smoother.NormalizeCoordinatesOn()
        smoother.BoundarySmoothingOff()
        smoother.FeatureEdgeSmoothingOff()
        smoother.NonManifoldSmoothingOn()
        smoother.Update()
        poly = smoother.GetOutput()

    if poly.GetNumberOfCells() > max_triangles:
        decimate = vtk.vtkQuadricDecimation()
        decimate.SetInputData(poly)
        decimate.SetTargetReduction(1.0 - max_triangles / poly.GetNumberOfCells())
        decimate.VolumePreservationOn()
        decimate.Update()
        poly = decimate.GetOutput()

    normals = vtk.vtkPolyDataNormals()
    normals.SetInputData(poly)
    normals.SplittingOff()
    normals.ConsistencyOn()
    normals.AutoOrientNormalsOn()
    normals.Update()
    poly = normals.GetOutput()

    # Voxel indices (minus the padding) -> RAS millimetres, centred on the heart.
    ijk = vtk_to_numpy(poly.GetPoints().GetData()).astype(np.float64) - 1.0
    points = ijk @ affine[:3, :3].T + affine[:3, 3] - center
    vectors = vtk_to_numpy(poly.GetPointData().GetNormals()) @ np.linalg.inv(affine[:3, :3])
    vectors /= np.linalg.norm(vectors, axis=1, keepdims=True) + 1e-12
    faces = vtk_to_numpy(poly.GetPolys().GetConnectivityArray()).reshape(-1, 3)
    if np.linalg.det(affine[:3, :3]) < 0:
        faces = faces[:, ::-1]
    return Mesh(points.astype(np.float32), vectors.astype(np.float32), np.ascontiguousarray(faces, dtype=np.int32))


def ventricular_function(volumes_ml: list[float]) -> dict:
    edv, esv = max(volumes_ml), min(volumes_ml)
    return {
        "edv_ml": round(edv, 1),
        "esv_ml": round(esv, 1),
        "stroke_volume_ml": round(edv - esv, 1),
        "ejection_fraction_percent": round(100 * (edv - esv) / edv, 1),
        "ed_phase": int(np.argmax(volumes_ml)),
        "es_phase": int(np.argmin(volumes_ml)),
    }


def _prim_name(key: str) -> str:
    return "".join(part.capitalize() for part in key.split("_"))


def _set_mesh(mesh: UsdGeom.Mesh, data: Mesh, time: Usd.TimeCode) -> None:
    mesh.GetPointsAttr().Set(Vt.Vec3fArray.FromNumpy(data.points), time)
    mesh.GetNormalsAttr().Set(Vt.Vec3fArray.FromNumpy(data.normals), time)
    mesh.GetFaceVertexCountsAttr().Set(Vt.IntArray.FromNumpy(np.full(len(data.faces), 3, dtype=np.int32)), time)
    mesh.GetFaceVertexIndicesAttr().Set(Vt.IntArray.FromNumpy(data.faces.ravel()), time)
    extent = Vt.Vec3fArray([Gf.Vec3f(*map(float, data.points.min(0))), Gf.Vec3f(*map(float, data.points.max(0)))])
    mesh.GetExtentAttr().Set(extent, time)


def _define_material(stage: Usd.Stage, structure: Structure) -> UsdShade.Material:
    path = f"/MedVerse/Looks/{_prim_name(structure.key)}"
    material = UsdShade.Material.Define(stage, path)
    shader = UsdShade.Shader.Define(stage, f"{path}/Surface")
    shader.CreateIdAttr("UsdPreviewSurface")
    shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*structure.color))
    shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(0.45)
    shader.CreateInput("clearcoat", Sdf.ValueTypeNames.Float).Set(0.25)
    shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(structure.opacity)
    # RTX renders partial opacity as refraction; ior 1 keeps translucent organs undistorted.
    shader.CreateInput("ior", Sdf.ValueTypeNames.Float).Set(1.0 if structure.opacity < 1 else 1.5)
    # Viewers raise this to highlight the structure.
    shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.0, 0.0, 0.0))
    material.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), "surface")
    return material


def _add_web_meshes(web_scene: trimesh.Scene, structure: Structure, meshes: list[Mesh], sampled: bool) -> None:
    """Add a structure to the browser (glTF) scene; animated ones get a node per phase, "key@NN"."""
    material = trimesh.visual.material.PBRMaterial(
        name=structure.key,
        baseColorFactor=[*structure.color, structure.opacity],
        metallicFactor=0.0,
        roughnessFactor=0.5,
        alphaMode="BLEND" if structure.opacity < 1 else "OPAQUE",
        doubleSided=True,
    )
    for phase, data in enumerate(meshes) if sampled else [(None, meshes[0])]:
        name = structure.key if phase is None else f"{structure.key}@{phase:02d}"
        geometry = trimesh.Trimesh(data.points, data.faces, vertex_normals=data.normals, process=False)
        geometry.visual = trimesh.visual.TextureVisuals(material=material)
        web_scene.add_geometry(geometry, node_name=name, geom_name=name)


def _add_lights_and_camera(stage: Usd.Stage, radius: float) -> None:
    dome = UsdLux.DomeLight.Define(stage, "/MedVerse/Lights/Dome")
    dome.CreateIntensityAttr(250.0)
    key = UsdLux.DistantLight.Define(stage, "/MedVerse/Lights/Key")
    key.CreateIntensityAttr(1200.0)
    key.CreateAngleAttr(2.0)
    # Shine from anterior-superior, slightly from the patient's left.
    key.AddRotateXYZOp().Set(Gf.Vec3f(-59.0, 0.0, 25.0))

    # Anterior view: camera on the patient's front (+Y in RAS), superior (+Z) up.
    camera = UsdGeom.Camera.Define(stage, CAMERA_PATH)
    camera.CreateFocalLengthAttr(35.0)
    camera.CreateClippingRangeAttr(Gf.Vec2f(1.0, 100_000.0))
    distance = 3.6 * radius
    camera.AddTransformOp().Set(Gf.Matrix4d((-1, 0, 0, 0), (0, 0, 1, 0), (0, 1, 0, 0), (0, distance, 0, 1)))


def build_scene(label_maps: list[tuple[np.ndarray, np.ndarray]], usd_path: Path, title: str, progress=None) -> dict:
    """Mesh each structure from per-phase label maps and write a USD scene plus a glTF copy
    (same path, .glb) for browsers. Both are Z-up, in millimetres, centred on the heart.

    label_maps holds (labels, voxel-to-RAS affine) per cardiac phase; phase 0 is the reference.
    """
    phases = len(label_maps)
    reference_labels, reference_affine = label_maps[0]
    heart_labels = [label for s in STRUCTURES if s.group == "Heart" for label in s.labels]
    heart_voxels = np.argwhere(np.isin(reference_labels, heart_labels))
    if heart_voxels.size == 0:
        raise ValueError("No heart structures were found in this scan")
    center = heart_voxels.mean(axis=0) @ reference_affine[:3, :3].T + reference_affine[:3, 3]

    stage = Usd.Stage.CreateNew(str(usd_path))
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 0.001)
    root = UsdGeom.Xform.Define(stage, "/MedVerse")
    stage.SetDefaultPrim(root.GetPrim())
    root.GetPrim().SetCustomDataByKey("medverse:title", title)
    root.GetPrim().SetCustomDataByKey("medverse:phases", phases)
    root.GetPrim().SetCustomDataByKey("medverse:center_ras_mm", Gf.Vec3d(*map(float, center)))
    animated = phases > 1
    if animated:
        stage.SetStartTimeCode(0)
        stage.SetEndTimeCode(phases - 1)
        stage.SetTimeCodesPerSecond(phases)  # one heartbeat per second
    UsdGeom.Scope.Define(stage, "/MedVerse/Looks")
    web_scene = trimesh.Scene()

    summaries, function = [], {}
    radius = 0.0
    work = [(s, list(range(phases)) if s.dynamic else [0]) for s in STRUCTURES]
    total, done = sum(len(indices) for _, indices in work), 0
    for structure, indices in work:
        budget = DYNAMIC_TRIANGLES if animated and structure.dynamic else STATIC_TRIANGLES
        meshes, volumes = [], []
        for index in indices:
            labels, affine = label_maps[index]
            mask = _clean_mask(np.isin(labels, structure.labels))
            voxel_ml = abs(np.linalg.det(affine[:3, :3])) / 1000
            volumes.append(float(mask.sum() * voxel_ml))
            meshes.append(_mesh(mask, affine, center, budget) if mask.any() else None)
            done += 1
            if progress:
                progress(done / total, f"Meshing {structure.name.lower()}")

        if not any(meshes):
            continue
        # Fill phases where the structure was missed with the nearest earlier mesh.
        first = next(mesh for mesh in meshes if mesh is not None)
        meshes = [first if mesh is None else mesh for mesh in meshes]
        meshes = [mesh if mesh is not None else meshes[i - 1] for i, mesh in enumerate(meshes)]

        prim_path = f"/MedVerse/Anatomy/{structure.group}/{_prim_name(structure.key)}"
        UsdGeom.Xform.Define(stage, f"/MedVerse/Anatomy/{structure.group}")
        mesh = UsdGeom.Mesh.Define(stage, prim_path)
        mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
        mesh.CreateDoubleSidedAttr(True)
        mesh.CreateDisplayColorPrimvar().Set([Gf.Vec3f(*structure.color)])
        mesh.CreateDisplayOpacityPrimvar().Set([structure.opacity])
        if structure.opacity < 1:
            # Translucent context should not darken the organs seen through it.
            UsdGeom.PrimvarsAPI(mesh).CreatePrimvar("doNotCastShadows", Sdf.ValueTypeNames.Bool).Set(True)
        mesh.CreatePointsAttr()
        mesh.CreateNormalsAttr()
        mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
        mesh.CreateFaceVertexCountsAttr()
        mesh.CreateFaceVertexIndicesAttr()
        mesh.CreateExtentAttr()
        sampled = animated and structure.dynamic
        for index, data in enumerate(meshes):
            _set_mesh(mesh, data, Usd.TimeCode(index) if sampled else Usd.TimeCode.Default())
        UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(_define_material(stage, structure))
        _add_web_meshes(web_scene, structure, meshes, sampled)

        prim = mesh.GetPrim()
        prim.SetCustomDataByKey("medverse:structure", structure.key)
        prim.SetCustomDataByKey("medverse:name", structure.name)
        prim.SetCustomDataByKey("medverse:group", structure.group)
        prim.SetCustomDataByKey("medverse:volume_ml", round(volumes[0], 1))
        if structure.group in ("Heart", "Vessels"):
            radius = max(radius, float(np.linalg.norm(meshes[0].points, axis=1).max()))

        summary = {
            "key": structure.key,
            "name": structure.name,
            "group": structure.group,
            "color": list(structure.color),
            "opacity": structure.opacity,
            "prim_path": prim_path,
            "material_path": f"/MedVerse/Looks/{_prim_name(structure.key)}",
            "volume_ml": round(volumes[0], 1),
            "triangles": int(len(meshes[0].faces)),
        }
        if sampled:
            summary["volumes_ml"] = [round(volume, 1) for volume in volumes]
            if structure.key in ("left_ventricle", "right_ventricle") and min(volumes) > 0:
                function[structure.key] = ventricular_function(volumes)
        summaries.append(summary)

    _add_lights_and_camera(stage, radius or 100.0)
    stage.GetRootLayer().Save()
    glb_path = usd_path.with_suffix(".glb")
    glb_path.write_bytes(trimesh.exchange.gltf.export_glb(web_scene, include_normals=True))
    return {
        "usd_path": str(usd_path),
        "glb_path": str(glb_path),
        "phases": phases,
        "time_codes_per_second": phases if animated else None,
        "camera_path": CAMERA_PATH,
        "center_ras_mm": [round(float(value), 2) for value in center],
        "structures": summaries,
        "function": function,
    }
