from pathlib import Path
import threading

import numpy as np
import SimpleITK as sitk
import torch
from monai.data import MetaTensor
from monai.inferers import SlidingWindowInferer
from monai.networks.nets import SegResNet
from monai.transforms import Compose, NormalizeIntensityd, Orientationd, ScaleIntensityd, Spacingd

BUNDLE_DIR = Path(__file__).resolve().parent.parent / "models" / "wholeBody_ct_segmentation"
MODEL_NAME = "MONAI wholeBody_ct_segmentation (SegResNet, 1.5 mm)"
MODEL_SPACING_MM = (1.5, 1.5, 1.5)


def load_frames(path: Path) -> list[sitk.Image]:
    """Read a CT volume as a list of 3D frames: one for a 3D scan, one per phase for 4D."""
    if path.suffix.lower() == ".dcm":
        # A DICOM file stands for its whole series in the same folder.
        reader = sitk.ImageFileReader()
        reader.SetFileName(str(path))
        reader.ReadImageInformation()
        series_uid = reader.GetMetaData("0020|000e").strip()
        image = sitk.ReadImage(sitk.ImageSeriesReader.GetGDCMSeriesFileNames(str(path.parent), series_uid))
    else:
        image = sitk.ReadImage(str(path))

    # Slicer sequence files (.seq.nrrd) load as one vector component per phase.
    phases = image.GetNumberOfComponentsPerPixel()
    if phases == 1:
        return [image]
    return [sitk.VectorIndexSelectionCast(image, index) for index in range(phases)]


def _to_ras_tensor(image: sitk.Image, device: torch.device) -> MetaTensor:
    array = sitk.GetArrayFromImage(image).transpose(2, 1, 0).astype(np.float32)  # (x, y, z)
    direction = np.array(image.GetDirection()).reshape(3, 3)
    affine = np.eye(4)
    affine[:3, :3] = direction @ np.diag(image.GetSpacing())
    affine[:3, 3] = image.GetOrigin()
    affine = np.diag([-1.0, -1.0, 1.0, 1.0]) @ affine  # ITK is LPS, MONAI models expect RAS
    return MetaTensor(torch.from_numpy(array)[None], affine=torch.from_numpy(affine)).to(device)


class Segmenter:
    """Whole-body CT segmentation with the same preprocessing as the bundle's inference.json."""

    def __init__(self):
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.network = SegResNet(
            spatial_dims=3,
            in_channels=1,
            out_channels=105,
            init_filters=32,
            blocks_down=(1, 2, 2, 4),
            blocks_up=(1, 1, 1),
            dropout_prob=0.2,
        )
        weights = torch.load(BUNDLE_DIR / "models" / "model.pt", map_location="cpu", weights_only=True)
        self.network.load_state_dict(weights)
        self.network.to(self.device).eval()
        self.preprocess = Compose([
            Orientationd(keys="image", axcodes="RAS"),
            Spacingd(keys="image", pixdim=MODEL_SPACING_MM, mode="bilinear"),
            NormalizeIntensityd(keys="image", nonzero=True),
            ScaleIntensityd(keys="image", minv=-1.0, maxv=1.0),
        ])
        window = dict(roi_size=(96, 96, 96), overlap=0.25, mode="gaussian", padding_mode="replicate")
        self.inferer = SlidingWindowInferer(sw_batch_size=4, **window)
        # When the GPU is short of memory (other programs share it), windows one at a time, and the
        # whole scan's output put together in the computer's memory instead.
        self.lean = SlidingWindowInferer(sw_batch_size=1, device=torch.device("cpu"), **window)

    @torch.inference_mode()
    def __call__(self, image: sitk.Image) -> tuple[np.ndarray, np.ndarray]:
        """Return the label map (x, y, z) on the 1.5 mm RAS grid and its voxel-to-RAS affine."""
        data = self.preprocess({"image": _to_ras_tensor(image, self.device)})["image"]
        try:
            try:
                logits = self.inferer(data[None], self.network)
            except torch.OutOfMemoryError:
                torch.cuda.empty_cache()
                logits = self.lean(data[None], self.network)
            labels = logits.argmax(dim=1)[0].to(torch.uint8).cpu().numpy()
            return labels, data.affine.cpu().numpy()
        finally:
            logits = None
            if torch.cuda.is_available():
                torch.cuda.empty_cache()  # the GPU's memory back for the other programs that share it


_segmenter = None
_segmenter_lock = threading.Lock()


def get_segmenter() -> Segmenter:
    global _segmenter
    with _segmenter_lock:
        if _segmenter is None:
            _segmenter = Segmenter()
        return _segmenter
