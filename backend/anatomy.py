from dataclasses import dataclass


@dataclass(frozen=True)
class Structure:
    key: str
    name: str
    group: str
    labels: tuple[int, ...]
    color: tuple[float, float, float]
    # Dynamic structures are re-meshed for every cardiac phase of a 4D scan;
    # static ones come from the reference phase only.
    dynamic: bool = True
    opacity: float = 1.0


# Label ids are the TotalSegmentator v1 classes predicted by the MONAI
# wholeBody_ct_segmentation bundle. Oxygenated blood pools are warm colors,
# deoxygenated ones cool, as in anatomy atlases.
STRUCTURES = (
    # Translucent myocardium keeps the ventricle cavities visible inside it.
    Structure("myocardium", "Myocardium", "Heart", (44,), (0.80, 0.42, 0.36), opacity=0.45),
    Structure("left_ventricle", "Left ventricle", "Heart", (46,), (0.93, 0.33, 0.30)),
    Structure("left_atrium", "Left atrium", "Heart", (45,), (0.98, 0.60, 0.45)),
    Structure("right_ventricle", "Right ventricle", "Heart", (48,), (0.22, 0.38, 0.86)),
    Structure("right_atrium", "Right atrium", "Heart", (47,), (0.40, 0.58, 0.94)),
    Structure("aorta", "Aorta", "Vessels", (7,), (0.85, 0.12, 0.15)),
    Structure("pulmonary_artery", "Pulmonary artery", "Vessels", (49,), (0.22, 0.33, 0.78)),
    Structure("inferior_vena_cava", "Inferior vena cava", "Vessels", (8,), (0.42, 0.40, 0.80)),
    Structure("trachea", "Trachea", "Airway", (43,), (0.55, 0.85, 0.90), dynamic=False),
    Structure("esophagus", "Esophagus", "Airway", (42,), (0.85, 0.70, 0.55), dynamic=False),
    Structure("lungs", "Lungs", "Lungs", tuple(range(13, 18)), (0.90, 0.75, 0.75), dynamic=False, opacity=0.2),
    Structure("ribs", "Ribs", "Skeleton", tuple(range(58, 82)), (0.92, 0.90, 0.82), dynamic=False, opacity=0.35),
    Structure("spine", "Spine", "Skeleton", tuple(range(18, 42)), (0.92, 0.90, 0.82), dynamic=False),
)
