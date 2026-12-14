import omni.kit.test

import medverse.anatomy
from medverse.anatomy.scene import AnatomyScene
from medverse.anatomy.slices import CTSlices


class TestWindow(omni.kit.test.AsyncTestCase):
    async def test_panel_is_created(self):
        window = medverse.anatomy.get_window()
        self.assertIsNotNone(window)
        self.assertEqual(window.title, "MedVerse XR")

    async def test_structure_lookup_matches_prim_and_descendants(self):
        anatomy = AnatomyScene()
        anatomy.structures = {"aorta": {"prim_path": "/MedVerse/Anatomy/Vessels/Aorta"}}
        self.assertEqual(anatomy.structure_at("/MedVerse/Anatomy/Vessels/Aorta"), "aorta")
        self.assertEqual(anatomy.structure_at("/MedVerse/Anatomy/Vessels/Aorta/Child"), "aorta")
        self.assertIsNone(anatomy.structure_at("/MedVerse/Anatomy/Vessels/AortaRoot"))

    async def test_slice_positions_follow_the_volume_box(self):
        slices = CTSlices(AnatomyScene())
        try:
            slices.volume = {
                "bounds_ras_mm": [[-100, -50, 0], [100, 50, 300]],
                "slices": {"axial": 300, "coronal": 100, "sagittal": 200},
            }
            self.assertEqual(slices.index_at("axial", None), 150)
            self.assertEqual(slices.index_at("axial", [0, 0, 150.5]), 150)
            self.assertEqual(slices.index_at("sagittal", [500, 0, 0]), 199)  # outside the scan
            self.assertAlmostEqual(slices.position_mm("coronal", 0), -49.5)
            slices.view = "coronal"
            slices.index["coronal"] = 0
            self.assertEqual(slices.position_text(), "1 / 100, P 49.5 mm")
        finally:
            slices.destroy()
