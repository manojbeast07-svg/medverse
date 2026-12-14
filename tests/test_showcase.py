"""The RTX showcase scene carries the tissue detail the page draws (backend/showcase.py)."""

import numpy as np
from pxr import Usd, UsdGeom, UsdShade

from backend.glb import Part
from backend.showcase import DETAIL, SURFACE_KEY, TISSUE_MDL, write_showcase


def triangle(name: str, openness=None) -> Part:
    points = np.array([[0, 0, 0], [10, 0, 0], [0, 10, 0]], dtype=np.float32)
    normals = np.tile([0, 0, 1], (3, 1)).astype(np.float32)
    return Part(name, points, normals, np.array([[0, 1, 2]]), None, openness)


def test_tissue_gets_the_detail_material_and_what_it_reads(tmp_path):
    usd_path = tmp_path / "showcase.usd"
    write_showcase([triangle(SURFACE_KEY, np.array([1.0, 0.5, 0.9])), triangle("ribs")], 1, {}, usd_path)
    assert (tmp_path / TISSUE_MDL.name).read_text() == TISSUE_MDL.read_text()  # beside the scene, as it refers to it
    stage = Usd.Stage.Open(str(usd_path))

    def shader(name):
        return UsdShade.Shader.Get(stage, f"/MedVerse/Looks/{name}/OmniSurface")

    heart, ribs = shader("HeartSurface"), shader("Ribs")
    assert heart.GetSourceAsset("mdl").path == "./MedVerseTissue.mdl" and heart.GetSourceAssetSubIdentifier("mdl") == "MedVerseTissue"
    values = [heart.GetInput(name).Get() for name in ("detail", "bump", "fat")]
    assert np.allclose(values, (1.0, *DETAIL[SURFACE_KEY]))  # stored as 32-bit floats
    assert ribs.GetInput("detail").Get() == 0.0  # plain OmniSurface
    mesh = UsdGeom.PrimvarsAPI(stage.GetPrimAtPath("/MedVerse/Anatomy/Heart/HeartSurface"))
    assert np.allclose(np.array(mesh.GetPrimvar("rest").Get()), triangle(SURFACE_KEY).points)
    assert np.allclose(np.array(mesh.GetPrimvar("openness").Get()), [1.0, 0.5, 0.9])
    assert mesh.GetPrimvar("rest").GetInterpolation() == UsdGeom.Tokens.vertex


def test_the_material_wraps_omnisurface_with_every_input_the_viewer_sets():
    text = TISSUE_MDL.read_text()
    assert "::OmniSurface::OmniSurfaceBase::OmniSurfaceBase(" in text
    for name in ("diffuse_reflection_color", "specular_reflection_roughness", "coat_weight", "coat_roughness", "subsurface_weight",
                 "enable_opacity", "geometry_opacity", "emission_weight", "emission_color", "emission_intensity",
                 "enable_specular_transmission", "specular_transmission_weight", "specular_transmission_color",
                 "specular_transmission_scattering_depth", "specular_transmission_dispersion_abbe", "thin_walled", "detail"):
        assert f" {name} = " in text, name
