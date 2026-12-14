import numpy as np

from backend.findings import LABELS, check_heart, widest_mm

AORTA = LABELS["aorta"][0]


def _tube(radius_mm: float, spacing=(0.5, 0.5, 1.0)) -> tuple[np.ndarray, np.ndarray]:
    """A straight vessel of this radius along the scan's z axis, in a label map of this voxel spacing."""
    shape = (160, 160, 120)  # long enough that the ball fitting inside is limited by the width
    x, y = np.meshgrid(np.arange(shape[0]) * spacing[0], np.arange(shape[1]) * spacing[1], indexing="ij")
    inside = (x - 40) ** 2 + (y - 40) ** 2 <= radius_mm**2
    labels = np.zeros(shape, dtype=np.uint8)
    labels[inside] = AORTA
    return labels, np.diag([*spacing, 1.0])


def _scene(ef: float | None, **volumes) -> dict:
    base = {"left_ventricle": 150.0, "left_atrium": 60.0, "myocardium": 150.0}
    structures = [{"key": key, "volume_ml": value} for key, value in {**base, **volumes}.items()]
    function = {"left_ventricle": {"edv_ml": 150.0, "ejection_fraction_percent": ef}} if ef is not None else {}
    return {"structures": structures, "function": function}


def test_measures_a_vessel_at_its_widest_in_millimetres():
    labels, affine = _tube(16.0)
    assert abs(widest_mm(labels, affine, (AORTA,)) - 32.0) < 1.5
    assert widest_mm(np.zeros((10, 10, 10), np.uint8), affine, (AORTA,)) is None


def test_finds_a_weak_pump_and_offers_its_treatment():
    checkup = check_heart(_scene(32.0))
    pump = checkup["findings"][0]
    assert checkup["verdict"] == "problem"
    assert pump["status"] == "problem" and pump["operation"] == "crt"
    assert "Pumping strength" in checkup["summary"].capitalize() or "pumping strength" in checkup["summary"]


def test_a_healthy_heart_has_no_problem_and_says_what_it_cannot_see():
    labels, affine = _tube(15.0)
    checkup = check_heart(_scene(62.0), labels, affine)
    assert checkup["verdict"] == "healthy"
    assert checkup["headline"].startswith("No problem found")
    assert all(finding["status"] == "normal" for finding in checkup["findings"])
    assert "rhythm" in checkup["not_seen"]


def test_a_scan_of_one_moment_leaves_the_pumping_unchecked():
    checkup = check_heart(_scene(None))
    assert checkup["findings"][0]["status"] == "unknown"
    assert checkup["verdict"] == "healthy"


def test_a_widened_aorta_is_worth_watching_and_an_aneurysm_a_problem():
    for radius, status in ((22.0, "watch"), (27.0, "problem")):
        labels, affine = _tube(radius)
        aorta = next(f for f in check_heart(_scene(60.0), labels, affine)["findings"] if f["key"] == "aorta")
        assert aorta["status"] == status
