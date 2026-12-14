"""Ambient occlusion baked into the meshes, on the GPU: how much open space each vertex sees
around it, from its part's own softened mask. Grooves and folds come out darker, as in real
light, and the page uses the darkest ones for the fat that lies in a heart's grooves.

A part's own mask only: occlusion from neighbouring parts would leave dark patches on pieces
the viewer pulls apart."""

import numpy as np
import torch

from .motion import device, smooth

DIRECTIONS = 96  # spread over the sphere; each vertex uses those in front of it
REACH_MM = 16.0
STEPS = 12
LIFT_MM = 1.5  # rays start just off the surface, clear of its own softened edge


def _sphere(count: int) -> torch.Tensor:
    """Evenly spread unit directions (a Fibonacci sphere), (count, 3)."""
    index = torch.arange(count, dtype=torch.float32) + 0.5
    z = 1 - 2 * index / count
    radius = torch.sqrt(1 - z * z)
    angle = np.pi * (3 - np.sqrt(5)) * index
    return torch.stack([radius * torch.cos(angle), radius * torch.sin(angle), z], dim=1)


def bake(mask: np.ndarray, affine: np.ndarray, center: np.ndarray, points: np.ndarray, normals: np.ndarray) -> np.ndarray:
    """Openness of each vertex, 0 (enclosed) to 1 (open sky). `mask` is the part's voxel mask on
    the label grid that `affine` maps to RAS; points and normals are in scene millimetres."""
    on = device()
    field = smooth(torch.from_numpy(mask.astype(np.float32)).to(on)[None], 1.0)
    shape = torch.tensor(mask.shape, device=on, dtype=torch.float32)
    to_voxels = torch.from_numpy(np.linalg.inv(affine[:3, :3]).T.astype(np.float32)).to(on)
    origin = torch.from_numpy((center - affine[:3, 3]).astype(np.float32)).to(on)
    p = torch.from_numpy(points.astype(np.float32)).to(on)
    n = torch.from_numpy(normals.astype(np.float32)).to(on)
    n = n / (n.norm(dim=1, keepdim=True) + 1e-9)
    directions = _sphere(DIRECTIONS).to(on)
    facing = n @ directions.t()  # (V, D): cosine weight of each direction
    weight = facing.clamp(min=0)
    distances = torch.linspace(1 / STEPS, 1, STEPS, device=on) * REACH_MM
    falloff = 1 - torch.linspace(0, 0.6, STEPS, device=on)  # nearer blockers count more
    openness = []
    for chunk in range(0, len(p), 4096):  # keeps each batch of samples small
        start = p[chunk : chunk + 4096, None, None, :] + LIFT_MM * n[chunk : chunk + 4096, None, None, :]
        rays = start + directions[None, :, None, :] * distances[None, None, :, None]  # (v, D, S, 3) mm
        ijk = (rays + origin) @ to_voxels
        normalised = 2 * ijk / (shape - 1) - 1
        grid = normalised.flip(-1).reshape(1, 1, 1, -1, 3)  # grid_sample takes (k, j, i)
        hits = torch.nn.functional.grid_sample(field[None], grid, align_corners=True, padding_mode="zeros")
        hits = hits.reshape(*rays.shape[:3]) * falloff
        blocked = hits.amax(dim=2)  # (v, D): the strongest blocker along each ray
        w = weight[chunk : chunk + 4096]
        openness.append(1 - (blocked * w).sum(1) / (w.sum(1) + 1e-9))
    return torch.cat(openness).clamp(0, 1).cpu().numpy()
