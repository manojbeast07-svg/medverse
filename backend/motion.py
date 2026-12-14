"""How the heart moves through a 4D scan.

Re-meshing a part at every moment gives it new vertices each time, so the page can only flip
between the moments. Here each part is meshed once, at a reference moment, and its vertices are
carried to every other moment by a smooth deformation: multi-channel demons registration of the
AI's labels, run on the GPU. The same vertices at every moment become morph targets, which the
page blends for smooth motion between the scanned moments.

Volumes are (C, I, J, K) tensors on the label grid; positions inside them are kept in
grid_sample's normalised coordinates, -1..1 along i, j and k.
"""

from collections.abc import Callable, Sequence

import numpy as np
import SimpleITK as sitk
import torch
import torch.nn.functional as F

LEVELS = ((4, 80), (2, 60), (1, 40))  # (downsampling, iterations), coarse to fine
CHANNEL_SIGMA = 1.0  # softening of each label mask before matching, voxels
FLUID_SIGMA = 1.0  # smoothing of each update
DIFFUSION_SIGMA = 1.5  # smoothing of the whole deformation after each update
SURFACE_SIGMA = 0.8  # as the meshes are made (scene._mesh)
MARGIN = 8  # voxels kept around the moving anatomy
TIME_SIGMA = 0.5  # smoothing of each vertex's path through the beat, in moments


def device() -> torch.device:
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def smooth(volume: torch.Tensor, sigma: float) -> torch.Tensor:
    """Gaussian blur of every channel of a (C, I, J, K) volume; sigma in voxels."""
    if sigma <= 0:
        return volume
    radius = max(1, int(np.ceil(3 * sigma)))
    x = torch.arange(-radius, radius + 1, device=volume.device, dtype=volume.dtype)
    kernel = torch.exp(-0.5 * (x / sigma) ** 2)
    kernel /= kernel.sum()
    out = volume.unsqueeze(1)
    for axis in range(3):
        shape = [1, 1, 1, 1, 1]
        shape[2 + axis] = kernel.numel()
        pad = [0] * 6  # F.pad runs from the last axis back
        pad[2 * (2 - axis)] = pad[2 * (2 - axis) + 1] = radius
        out = F.conv3d(F.pad(out, pad, mode="replicate"), kernel.view(shape))
    return out.squeeze(1)


def identity(shape: Sequence[int], on: torch.device) -> torch.Tensor:
    """(3, I, J, K): each voxel's own normalised position."""
    axes = [torch.linspace(-1, 1, n, device=on) for n in shape]
    return torch.stack(torch.meshgrid(*axes, indexing="ij"))


def sample(volume: torch.Tensor, points: torch.Tensor) -> torch.Tensor:
    """Trilinear samples of a (C, I, J, K) volume at normalised positions (3, ...) -> (C, ...)."""
    grid = points.reshape(3, -1).flip(0).t().reshape(1, 1, 1, -1, 3)  # grid_sample takes (k, j, i)
    out = F.grid_sample(volume.unsqueeze(0), grid, mode="bilinear", padding_mode="border", align_corners=True)
    return out.reshape(volume.shape[0], *points.shape[1:])


def resize(volume: torch.Tensor, shape: Sequence[int]) -> torch.Tensor:
    return F.interpolate(volume.unsqueeze(0), size=tuple(shape), mode="trilinear", align_corners=True)[0]


def gradient(volume: torch.Tensor) -> torch.Tensor:
    """Per-voxel gradient of each channel, (C, 3, I, J, K), in units per voxel."""
    return torch.stack(torch.gradient(volume, dim=(1, 2, 3)), dim=1)


def _scale(shape: Sequence[int], on: torch.device) -> torch.Tensor:
    """Voxels per normalised unit along i, j, k."""
    return torch.tensor([(n - 1) / 2 for n in shape], device=on, dtype=torch.float32).view(3, 1, 1, 1)


def register(fixed: torch.Tensor, moving: torch.Tensor, start: torch.Tensor | None = None) -> torch.Tensor:
    """Multi-channel demons: a smooth displacement u (3, I, J, K), normalised, with
    moving(x + u(x)) matching fixed(x), so x + u(x) is where the fixed volume's point x lies in the
    moving one. `start` is a displacement to begin from, such as a neighbouring moment's."""
    u = start
    for factor, iterations in LEVELS:
        shape = [max(8, round(n / factor)) for n in fixed.shape[1:]]
        f = resize(smooth(fixed, 0.5 * (factor - 1)), shape) if factor > 1 else fixed
        m = resize(smooth(moving, 0.5 * (factor - 1)), shape) if factor > 1 else moving
        u = torch.zeros(3, *shape, device=fixed.device) if u is None else resize(u, shape)
        base = identity(shape, fixed.device)
        scale = _scale(shape, fixed.device)
        fixed_gradient = gradient(f)
        for _ in range(iterations):
            warped = sample(m, base + u)
            difference = warped - f
            force = (gradient(warped) + fixed_gradient) / 2
            # Thirion's normalisation keeps each step under half a voxel.
            step = -(difference.unsqueeze(1) * force).sum(0) / ((force * force).sum((0, 1)) + (difference * difference).sum(0) + 1e-4)
            u = smooth(u + smooth(step, FLUID_SIGMA) / scale, DIFFUSION_SIGMA)
    return u


def dice(a: torch.Tensor, b: torch.Tensor) -> float:
    a, b = a > 0.5, b > 0.5
    total = a.sum() + b.sum()
    return 1.0 if total == 0 else float(2 * (a & b).sum() / total)


def vertex_normals(points: torch.Tensor, faces: torch.Tensor) -> torch.Tensor:
    """Area-weighted vertex normals of (..., V, 3) points on shared faces (F, 3)."""
    a, b, c = points[..., faces[:, 0], :], points[..., faces[:, 1], :], points[..., faces[:, 2], :]
    face_normals = torch.cross(b - a, c - a, dim=-1)
    normals = torch.zeros_like(points)
    for corner in range(3):
        normals.index_add_(-2, faces[:, corner], face_normals)
    return normals / (normals.norm(dim=-1, keepdim=True) + 1e-12)


def _smoothing_operator(faces: torch.Tensor, count: int) -> Callable[[torch.Tensor], torch.Tensor]:
    """Umbrella Laplacian of a mesh: each vertex's offset to the mean of its neighbours."""
    edges = torch.cat([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges = torch.unique(torch.cat([edges, edges.flip(1)]), dim=0)
    degree = torch.zeros(count, device=faces.device).index_add_(0, edges[:, 0], torch.ones(len(edges), device=faces.device))

    def laplacian(points: torch.Tensor) -> torch.Tensor:  # (..., V, 3)
        total = torch.zeros_like(points).index_add_(-2, edges[:, 0], points[..., edges[:, 1], :])
        return total / degree.clamp(min=1).unsqueeze(-1) - points

    return laplacian


def inverse(field: torch.Tensor, iterations: int = 12) -> torch.Tensor:
    """The inverse of a displacement: v with v(y) = u(y - v(y)), so y - v(y) is where the point
    of the deformed (moving) volume at y came from in the fixed one. Normalised units."""
    base = identity(field.shape[1:], field.device)
    back = field.clone()
    for _ in range(iterations):
        back = sample(field, base - back)
    return back


class Motion:
    """The deformation of the moving anatomy from a reference moment to every moment of a scan."""

    def __init__(
        self,
        label_maps: Sequence[np.ndarray],
        reference: int,
        channels: Sequence[Sequence[int]],
        progress: Callable[[float, str], None] = lambda fraction, message: None,
    ):
        self.on = device()
        self.reference = reference
        self.phases = len(label_maps)
        moving = [label for group in channels for label in group]
        # Work in a box around everything that moves, at any moment.
        anywhere = np.zeros(label_maps[0].shape, bool)
        for labels in label_maps:
            anywhere |= np.isin(labels, moving)
        hits = np.argwhere(anywhere)
        self.low = np.maximum(hits.min(0) - MARGIN, 0)
        high = np.minimum(hits.max(0) + MARGIN + 1, label_maps[0].shape)
        self.crop = tuple(slice(int(lo), int(hi)) for lo, hi in zip(self.low, high))
        self.shape = [int(hi - lo) for lo, hi in zip(self.low, high)]
        self.label_maps = [np.ascontiguousarray(labels[self.crop]) for labels in label_maps]

        def soft(labels: np.ndarray) -> torch.Tensor:
            masks = [torch.from_numpy(np.isin(labels, group).astype(np.float32)) for group in channels]
            return smooth(torch.stack(masks).to(self.on), CHANNEL_SIGMA)

        fixed = soft(self.label_maps[reference])
        self.fields: list[torch.Tensor] = [torch.zeros(3, *self.shape, device=self.on) for _ in range(self.phases)]
        self.fit: list[float] = [1.0] * self.phases
        # Round the beat from the reference, each moment starting from its neighbour's answer.
        order = [(reference + step) % self.phases for step in range(1, self.phases)]
        previous = None
        base = identity(self.shape, self.on)
        for done, phase in enumerate(order, start=1):
            moving_soft = soft(self.label_maps[phase])
            field = register(fixed, moving_soft, previous)
            self.fields[phase] = field
            self.fit[phase] = float(np.mean([dice(sample(moving_soft[c : c + 1], base + field)[0], fixed[c]) for c in range(len(channels))]))
            previous = field
            progress(done / len(order), f"Following the heartbeat, moment {done} of {len(order)}")

    def sources(self, affine: np.ndarray, center: np.ndarray, spacing: float) -> tuple[np.ndarray, dict]:
        """For each moment, where each point of the moving region was at the reference moment:
        displacements d (scene millimetres) on a grid along the scene axes, the reference point of
        y being y - d(y). Returns (phases, nz, ny, nx, 3) float32 and the grid's description."""
        corners = np.array(list(np.ndindex(2, 2, 2)), dtype=np.float64) * (np.array(self.shape) - 1) + self.low
        scene = corners @ affine[:3, :3].T + affine[:3, 3] - center
        low, high = scene.min(axis=0), scene.max(axis=0)
        size = np.maximum(2, np.ceil((high - low) / spacing).astype(int) + 1)
        first = low + 0.5 * ((high - low) - (size - 1) * spacing)  # centre the grid on the region
        axes = [torch.arange(n, device=self.on, dtype=torch.float32) * spacing + float(first[a]) for a, n in enumerate(size)]
        z, y, x = torch.meshgrid(axes[2], axes[1], axes[0], indexing="ij")
        points = torch.stack([x, y, z], dim=-1)  # (nz, ny, nx, 3) scene mm
        to_voxels = torch.from_numpy(np.linalg.inv(affine[:3, :3]).T.astype(np.float32)).to(self.on)
        offset = torch.from_numpy((center - affine[:3, 3]).astype(np.float32)).to(self.on)
        voxels = (points + offset) @ to_voxels - torch.from_numpy(self.low.astype(np.float32)).to(self.on)
        scale = torch.tensor([(n - 1) / 2 for n in self.shape], device=self.on)
        at = (voxels / scale - 1).permute(3, 0, 1, 2)  # (3, nz, ny, nx) normalised, (i, j, k)
        to_mm = torch.from_numpy(affine[:3, :3].astype(np.float32)).to(self.on)
        frames = []
        for field in self.fields:
            back = sample(inverse(field), at) * scale.view(3, 1, 1, 1)  # voxels
            frames.append((back.permute(1, 2, 3, 0) @ to_mm.t()).cpu().numpy())
        grid = {"size": [int(n) for n in size], "spacing_mm": spacing, "origin_mm": [round(float(v), 3) for v in first]}
        return np.stack(frames).astype(np.float32), grid

    def surface(self, phase: int, labels: Sequence[int], grow: int = 0, blur: float = SURFACE_SIGMA) -> torch.Tensor:
        """A part's softened mask at one moment, as its mesh was made (grown by `grow` voxels)."""
        mask = np.isin(self.label_maps[phase], labels).astype(np.uint8)
        if grow:
            mask = sitk.GetArrayFromImage(sitk.BinaryDilate(sitk.GetImageFromArray(mask), [grow] * 3))
        return smooth(torch.from_numpy(mask.astype(np.float32)).to(self.on)[None], blur)

    def follow(
        self,
        points_ijk: np.ndarray,
        faces: np.ndarray,
        labels: Sequence[int],
        iso: float,
        grow: int = 0,
        settle: int = 2,
        blur: float = SURFACE_SIGMA,
        relax: int = 2,
    ) -> np.ndarray:
        """Carry a reference-moment mesh (voxel coordinates of the full label grid) through the
        beat: each vertex is moved by the deformation, settled onto that moment's surface of the
        part (its mask blurred by `blur` voxels, at `iso`), relaxed along it, and its path smoothed
        in time. Returns (phases, V, 3) positions in voxel coordinates."""
        scale = torch.tensor([(n - 1) / 2 for n in self.shape], device=self.on)
        local = torch.from_numpy(points_ijk.astype(np.float32)).to(self.on) - torch.from_numpy(self.low.astype(np.float32)).to(self.on)
        start = (local / scale - 1).t()  # (3, V) normalised
        faces_t = torch.from_numpy(faces.astype(np.int64)).to(self.on)
        laplacian = _smoothing_operator(faces_t, len(points_ijk))
        paths = []
        for phase in range(self.phases):
            moved = start + sample(self.fields[phase], start)
            if settle:
                field = self.surface(phase, labels, grow, blur)
                field_gradient = gradient(field)[0] * scale.view(3, 1, 1, 1)  # per normalised unit
                for _ in range(settle):
                    value = sample(field, moved)[0] - iso
                    direction = sample(field_gradient, moved)
                    step = -value * direction / ((direction * direction).sum(0) + 1e-6)
                    length = (step * scale.view(3, 1)).norm(dim=0, keepdim=True)  # voxels
                    moved = moved + 0.8 * step * torch.clamp(0.5 / (length + 1e-6), max=1.0)
                    # Relax the vertices along the surface again so the settling leaves no ripples.
                    points = ((moved + 1) * scale.view(3, 1)).t()
                    for _ in range(relax):
                        points = points + 0.5 * laplacian(points)
                        points = points - 0.53 * laplacian(points)
                    moved = (points / scale - 1).t()
            paths.append(((moved + 1) * scale.view(3, 1)).t())
        paths = torch.stack(paths)  # (phases, V, 3) voxels, cropped grid
        # The AI labels each moment on its own; a little smoothing in time steadies the motion.
        if TIME_SIGMA > 0 and self.phases > 2:
            offsets = torch.arange(-2, 3, device=self.on, dtype=torch.float32)
            weights = torch.exp(-0.5 * (offsets / TIME_SIGMA) ** 2)
            weights /= weights.sum()
            paths = sum(w * torch.roll(paths, int(o), dims=0) for w, o in zip(weights, offsets))
        paths = paths + torch.from_numpy(self.low.astype(np.float32)).to(self.on)
        return paths.cpu().numpy()
