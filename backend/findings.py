"""A check-up of the heart from the AI's measurements of a scan, for the Heart Explorer.

It looks at what a CT scan shows: how strongly the heart pumps (only a scan of a whole heartbeat
shows that), how big its main pump, upper left room and muscle are, and how wide its two great
arteries are. Each finding comes in plain words with the typical adult range, whether it looks
normal, worth watching or a problem, and what doctors might do. A CT scan cannot show the heart's
rhythm, nor, without a dedicated study, blockages inside its own arteries; the check says so.

An illustration for learning and demonstration, with typical adult ranges and no allowance for a
person's size, age or sex: not a diagnosis.
"""

import json
from pathlib import Path

import nibabel as nib
import numpy as np
from scipy import ndimage

from .anatomy import STRUCTURES

LABELS = {structure.key: structure.labels for structure in STRUCTURES}
MUSCLE_DENSITY = 1.05  # g/mL: the heart muscle's mass from its volume

# What a CT scan cannot show, said with every check-up.
NOT_SEEN = (
    "This check can't see the heart's rhythm (an ECG shows that), or blockages inside the heart's own "
    "arteries (a coronary CT angiogram study does)."
)
DISCLAIMER = "An AI illustration for learning, using typical adult ranges: not a diagnosis."


def _finding(key, title, value, typical, status, explain, treatment=None, operation=None) -> dict:
    return {
        "key": key,
        "title": title,
        "value": value,
        "typical": typical,
        "status": status,  # "normal", "watch", "problem", or "unknown" (not checked)
        "explain": explain,
        "treatment": treatment,
        "operation": operation,  # an operation the Heart Explorer can show for it
    }


def widest_mm(labels: np.ndarray, affine: np.ndarray, ids: tuple[int, ...]) -> float | None:
    """How wide a vessel is at its widest, in mm: the diameter of the largest ball that fits inside
    the AI's outline of it (twice the greatest distance from inside it to its edge)."""
    mask = np.isin(labels, ids)
    if mask.sum() < 50:
        return None
    spacing = np.linalg.norm(affine[:3, :3], axis=0)
    # Pad, so the outline's edge is background even where the scan cuts the vessel.
    distance = ndimage.distance_transform_edt(np.pad(mask, 1), sampling=spacing)
    return float(2 * distance.max())


def _pump(function: dict) -> dict:
    left = function.get("left_ventricle")
    if not left:
        return _finding(
            "pump", "Pumping strength", "—", "55 to 70%", "unknown",
            "A scan of one moment can't show how hard the heart pumps: that needs a scan of a whole heartbeat.",
        )
    ef = left["ejection_fraction_percent"]
    value = f"{ef:.0f}%"
    if ef >= 50:
        return _finding("pump", "Pumping strength", value, "55 to 70%", "normal",
                        f"Each beat pushes out {ef:.0f}% of the blood in the main pump: a healthy share.")
    if ef > 40:
        return _finding("pump", "Pumping strength", value, "55 to 70%", "watch",
                        f"Each beat pushes out {ef:.0f}% of the blood in the main pump: a little weaker than usual.",
                        "Doctors would check it again, and may start medicines that help the heart.")
    return _finding(
        "pump", "Pumping strength", value, "55 to 70%", "problem",
        f"Weak pump: each beat pushes out only {ef:.0f}% of the blood in the main pump, so the body gets less "
        "than it needs. This is a sign of heart failure.",
        "Medicines that help the heart, and when the pump stays this weak, a special pacemaker (CRT) that makes "
        "the main pump's walls squeeze together again.",
        "crt",
    )


def _right_pump(function: dict) -> dict | None:
    right = function.get("right_ventricle")
    if not right:
        return None
    ef = right["ejection_fraction_percent"]
    status = "normal" if ef >= 45 else "watch" if ef >= 35 else "problem"
    explain = {
        "normal": "The right pump, which sends blood to the lungs, squeezes well.",
        "watch": f"The right pump, which sends blood to the lungs, pushes out {ef:.0f}% with each beat: a little weak.",
        "problem": f"The right pump, which sends blood to the lungs, is weak: it pushes out only {ef:.0f}% with each beat.",
    }[status]
    treatment = None if status == "normal" else "Treating what tires it: often a weak left side, or high pressure in the lungs."
    return _finding("right_pump", "Right pump strength", f"{ef:.0f}%", "45 to 70%", status, explain, treatment)


def _main_pump_size(volumes: dict, function: dict) -> dict:
    left = function.get("left_ventricle")
    volume = left["edv_ml"] if left else volumes.get("left_ventricle", 0.0)
    status = "normal" if volume <= 200 else "watch" if volume <= 230 else "problem"
    explain = {
        "normal": f"The main pump holds {volume:.0f} mL{' when full' if left else ''}: a usual size.",
        "watch": f"The main pump holds {volume:.0f} mL when full: a little larger than usual.",
        "problem": f"Enlarged main pump: it holds {volume:.0f} mL when full. Stretched, it pumps less well.",
    }[status]
    treatment = None if status == "normal" else "Medicines that ease its work, and treating what stretched it."
    return _finding("main_pump_size", "Main pump size", f"{volume:.0f} mL", "up to about 200 mL", status, explain, treatment)


def _upper_left_room(structures: list[dict]) -> dict | None:
    atrium = next((s for s in structures if s["key"] == "left_atrium"), None)
    if not atrium:
        return None
    volume = max(atrium.get("volumes_ml") or [atrium.get("volume_ml", 0.0)])
    status = "normal" if volume <= 110 else "watch" if volume <= 150 else "problem"
    explain = {
        "normal": f"The upper left room holds {volume:.0f} mL at most: a usual size.",
        "watch": f"The upper left room holds {volume:.0f} mL: a little enlarged.",
        "problem": f"Enlarged upper left room: it holds {volume:.0f} mL.",
    }[status]
    treatment = None if status == "normal" else (
        "Watched, as an enlarged left atrium makes an irregular heartbeat more likely (which ablation can treat)."
    )
    return _finding("left_atrium_size", "Upper left room size", f"{volume:.0f} mL", "up to about 110 mL", status, explain, treatment)


def _muscle(volumes: dict) -> dict | None:
    volume = volumes.get("myocardium")
    if not volume:
        return None
    mass = MUSCLE_DENSITY * volume
    status = "normal" if mass <= 200 else "watch" if mass <= 240 else "problem"
    explain = {
        "normal": f"The main pump's muscle weighs about {mass:.0f} g: a usual amount.",
        "watch": f"The main pump's muscle weighs about {mass:.0f} g: a little thick.",
        "problem": f"Thickened heart muscle: about {mass:.0f} g. It often comes from years of high blood pressure, "
        "or a valve that is hard to push blood through.",
    }[status]
    treatment = None if status == "normal" else "Controlling blood pressure, and treating a narrowed valve."
    return _finding("muscle", "Heart muscle", f"{mass:.0f} g", "about 90 to 200 g", status, explain, treatment)


def _aorta(width: float | None) -> dict | None:
    if width is None:
        return None
    status = "normal" if width < 40 else "watch" if width < 50 else "problem"
    explain = {
        "normal": f"The aorta is about {width:.0f} mm across at its widest: a usual width.",
        "watch": f"The aorta is about {width:.0f} mm across at its widest: a little widened.",
        "problem": f"Widened aorta (an aneurysm): about {width:.0f} mm across. A wall stretched this far can tear.",
    }[status]
    treatment = {
        "normal": None,
        "watch": "Checked with a scan every year or so, with blood pressure kept low.",
        "problem": "Repaired before it can tear: with surgery, or a stent graft slid in through an artery.",
    }[status]
    return _finding("aorta", "Aorta width", f"{width:.0f} mm", "under 40 mm", status, explain, treatment)


def _pulmonary_artery(width: float | None) -> dict | None:
    if width is None:
        return None
    status = "normal" if width < 29 else "watch" if width < 35 else "problem"
    explain = {
        "normal": f"The pulmonary artery is about {width:.0f} mm across: a usual width.",
        "watch": f"The pulmonary artery is about {width:.0f} mm across: wider than usual, which can be a sign of high "
        "blood pressure in the lungs.",
        "problem": f"Widened pulmonary artery: about {width:.0f} mm across, a sign of high blood pressure in the lungs.",
    }[status]
    treatment = None if status == "normal" else "Tests of the pressure in the lungs, and medicines that open their vessels."
    return _finding("pulmonary_artery", "Pulmonary artery width", f"{width:.0f} mm", "under 29 mm", status, explain, treatment)


def check_heart(scene: dict, labels: np.ndarray | None = None, affine: np.ndarray | None = None) -> dict:
    """The check-up of a segmented scan: its findings, and a verdict over them. `labels` and
    `affine` (the AI's label map at the reference moment) give the arteries' widths."""
    structures = scene["structures"]
    volumes = {s["key"]: s.get("volume_ml", 0.0) for s in structures}
    function = scene.get("function") or {}
    widths = {key: widest_mm(labels, affine, LABELS[key]) if labels is not None else None for key in ("aorta", "pulmonary_artery")}
    findings = [
        _pump(function),
        _right_pump(function),
        _main_pump_size(volumes, function),
        _upper_left_room(structures),
        _muscle(volumes),
        _aorta(widths["aorta"]),
        _pulmonary_artery(widths["pulmonary_artery"]),
    ]
    findings = [finding for finding in findings if finding]
    problems = [finding for finding in findings if finding["status"] == "problem"]
    watch = [finding for finding in findings if finding["status"] == "watch"]
    if problems:
        verdict = "problem"
        summary = "Found: " + ", ".join(finding["title"].lower() for finding in problems) + "."
        headline = "Problem found" if len(problems) == 1 else f"{len(problems)} problems found"
    elif watch:
        verdict = "watch"
        headline = "Nothing serious found"
        summary = "Worth keeping an eye on: " + ", ".join(finding["title"].lower() for finding in watch) + "."
    else:
        verdict = "healthy"
        headline = "No problem found: the heart looks healthy"
        summary = "In everything this check can see, the heart looks healthy."
    return {
        "verdict": verdict,
        "headline": headline,
        "summary": summary,
        "findings": findings,
        "not_seen": NOT_SEEN,
        "disclaimer": DISCLAIMER,
    }


def check_presentation(processed: Path) -> dict:
    """Run the check-up for a dataset already presented (its folder under data/processed) and add it
    to its presentation.json, without building the rest again."""
    scene = json.loads((processed / "scene.json").read_text())
    reference = (scene.get("function") or {}).get("left_ventricle", {}).get("ed_phase", 0)
    image = nib.load(processed / "labels" / f"phase_{reference:02d}.nii.gz")
    checkup = check_heart(scene, np.asarray(image.dataobj, dtype=np.uint8), image.affine)
    manifest_path = processed / "presentation" / "presentation.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["checkup"] = checkup
    manifest_path.write_text(json.dumps(manifest, indent=2))
    return checkup


if __name__ == "__main__":
    import sys

    root = Path(__file__).resolve().parent.parent / "data" / "processed"
    for dataset_id in sys.argv[1:]:
        result = check_presentation(root / dataset_id)
        print(dataset_id, result["headline"])
        for finding in result["findings"]:
            print(f"  {finding['status']:8} {finding['title']}: {finding['value']} (typical {finding['typical']})")
