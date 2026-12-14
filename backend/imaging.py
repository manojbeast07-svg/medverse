from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
from itertools import product
from pathlib import Path
import threading

import numpy as np
import SimpleITK as sitk
from PIL import Image

from .anatomy import STRUCTURES
from .segmentation import load_frames

# Window width and level in Hounsfield units.
WINDOWS = {
    "cardiac": (1000, 300),
    "soft_tissue": (400, 40),
    "lung": (1500, -600),
    "bone": (1800, 400),
}
# RAS directions of an image's columns (left to right) and rows (top to bottom), in
# radiological convention: the patient's right on the image left, anterior or superior on top.
VIEWS = {
    "axial": ((-1, 0, 0), (0, -1, 0)),
    "coronal": ((-1, 0, 0), (0, 0, -1)),
    "sagittal": ((0, -1, 0), (0, 0, -1)),
}
NORMAL_AXIS = {"axial": 2, "coronal": 1, "sagittal": 0}
MAX_SIDE = 768  # pixels along the longest side of a slice image
LABEL_FILL = 0.3
LABEL_EDGE = 0.9
AIR_HU = -1024.0


@dataclass
class Volume:
    """A CT file opened for slicing: one frame per cardiac phase, on a common RAS box."""

    frames: list[sitk.Image]
    bounds: np.ndarray  # (2, 3) RAS millimetres, outer edges of the voxels
    pixel_mm: float

    @property
    def slices(self) -> dict[str, int]:
        extent = self.bounds[1] - self.bounds[0]
        return {view: max(1, round(extent[axis] / self.pixel_mm)) for view, axis in NORMAL_AXIS.items()}

    def position_mm(self, view: str, index: int) -> float:
        """RAS coordinate of a slice along the view's normal axis."""
        axis = NORMAL_AXIS[view]
        low, high = self.bounds[:, axis]
        return float(low + (index + 0.5) * (high - low) / self.slices[view])


def _bounds_ras(image: sitk.Image) -> np.ndarray:
    edges = [(-0.5, size - 0.5) for size in image.GetSize()]
    corners = np.array([image.TransformContinuousIndexToPhysicalPoint(corner) for corner in product(*edges)])
    corners[:, :2] *= -1  # ITK is LPS
    return np.stack([corners.min(axis=0), corners.max(axis=0)])


_volume_lock = threading.Lock()
_volume: tuple[tuple, Volume] | None = None


def open_volume(path: Path) -> Volume:
    """Load a CT file for slicing; the most recently used one stays in memory."""
    global _volume
    key = (str(path), path.stat().st_mtime_ns)
    with _volume_lock:
        if _volume is None or _volume[0] != key:
            _volume = None  # free the previous volume before reading the next
            frames = load_frames(path)
            bounds = _bounds_ras(frames[0])
            pixel_mm = max(min(frames[0].GetSpacing()), float((bounds[1] - bounds[0]).max()) / MAX_SIDE)
            _volume = (key, Volume(frames, bounds, pixel_mm))
        return _volume[1]


def forget_volumes(folder: Path) -> None:
    """Drop the cached volume if it was read from `folder`, which is being deleted."""
    global _volume
    with _volume_lock:
        if _volume is not None and Path(_volume[0][0]).is_relative_to(folder):
            _volume = None
    _read_labels.cache_clear()


@lru_cache(maxsize=64)
def _read_labels(path: str, mtime_ns: int) -> sitk.Image:
    return sitk.ReadImage(path)


def read_labels(path: Path) -> sitk.Image:
    """Read one phase's label map; cached until the file changes."""
    return _read_labels(str(path), path.stat().st_mtime_ns)


def _palette(keys: set[str] | None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Map model labels to an index per shown structure, and those indices to colors and fill strengths."""
    region = np.zeros(256, np.uint8)
    colors, fills = [(0.0, 0.0, 0.0)], [0.0]
    for structure in STRUCTURES:
        if keys is None or structure.key in keys:
            region[list(structure.labels)] = len(colors)
            colors.append(structure.color)
            # Context drawn translucent in 3D, such as the lungs, is filled faintly so the CT shows through.
            fills.append(LABEL_FILL * structure.opacity**0.5)
    return region, np.array(colors), np.array(fills)


def render_slice(
    volume: Volume,
    view: str,
    index: int,
    phase: int = 0,
    window: str = "cardiac",
    labels: sitk.Image | None = None,
    keys: set[str] | None = None,
) -> np.ndarray:
    """Return an (rows, columns, 3) uint8 slice image spanning the volume's box."""
    columns, rows = (np.array(direction, float) for direction in VIEWS[view])
    column_axis, row_axis = int(np.abs(columns).argmax()), int(np.abs(rows).argmax())
    low, high = volume.bounds
    extent = high - low
    width = max(1, round(extent[column_axis] / volume.pixel_mm))
    height = max(1, round(extent[row_axis] / volume.pixel_mm))
    spacing = (extent[column_axis] / width, extent[row_axis] / height)

    # Centre of the top-left pixel, in RAS.
    origin = np.empty(3)
    origin[NORMAL_AXIS[view]] = volume.position_mm(view, index)
    for axis, direction, step in ((column_axis, columns, spacing[0]), (row_axis, rows, spacing[1])):
        start = high[axis] if direction[axis] < 0 else low[axis]
        origin[axis] = start + direction[axis] * step / 2

    lps = np.array([-1.0, -1.0, 1.0])
    columns, rows = columns * lps, rows * lps
    reference = sitk.Image(width, height, 1, sitk.sitkUInt8)
    reference.SetSpacing((*spacing, 1.0))
    reference.SetOrigin(tuple(origin * lps))
    reference.SetDirection(tuple(np.column_stack([columns, rows, np.cross(columns, rows)]).ravel()))

    ct = sitk.Resample(volume.frames[phase], reference, sitk.Transform(), sitk.sitkLinear, AIR_HU, sitk.sitkFloat32)
    window_width, level = WINDOWS[window]
    gray = np.clip((sitk.GetArrayFromImage(ct)[0] - (level - window_width / 2)) / window_width, 0.0, 1.0)
    rgb = np.repeat(gray[..., None], 3, axis=2)

    if labels is not None:
        # Labels come from the model's 1.5 mm grid; Gaussian label interpolation keeps outlines smooth.
        resampled = sitk.Resample(labels, reference, sitk.Transform(), sitk.sitkLabelGaussian, 0, sitk.sitkUInt8)
        region, colors, fills = _palette(keys)
        regions = region[sitk.GetArrayFromImage(resampled)[0]]
        edge = np.zeros(regions.shape, bool)
        edge[:-1] |= regions[:-1] != regions[1:]
        edge[1:] |= regions[1:] != regions[:-1]
        edge[:, :-1] |= regions[:, :-1] != regions[:, 1:]
        edge[:, 1:] |= regions[:, 1:] != regions[:, :-1]
        alpha = np.where(regions == 0, 0.0, np.where(edge, LABEL_EDGE, fills[regions]))[..., None]
        rgb = rgb * (1 - alpha) + colors[regions] * alpha

    return (rgb * 255 + 0.5).astype(np.uint8)


def encode_png(image: np.ndarray) -> bytes:
    buffer = BytesIO()
    Image.fromarray(image).save(buffer, format="PNG", compress_level=1)
    return buffer.getvalue()
