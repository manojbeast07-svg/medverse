import json
import struct

import numpy as np

from backend.glb import Part, write_glb
from backend.motion import Motion
from backend.occlusion import bake
from backend.scene import _mesh

SIZE = 48
IDENTITY = np.eye(4)  # 1 mm voxels; mesh points then come out in voxel coordinates
LV = (46,)


def _ball(center, radius) -> np.ndarray:
    i, j, k = np.indices((SIZE, SIZE, SIZE))
    return (i - center[0]) ** 2 + (j - center[1]) ** 2 + (k - center[2]) ** 2 <= radius**2


def _labels(*balls) -> np.ndarray:
    labels = np.zeros((SIZE, SIZE, SIZE), np.uint8)
    for center, radius in balls:
        labels[_ball(center, radius)] = LV[0]
    return labels


def test_carries_a_mesh_onto_the_part_at_each_moment():
    # A ventricle that grows and shifts between two moments.
    start, end = ((24, 24, 24), 9), ((27, 24, 24), 11)
    motion = Motion([_labels(start), _labels(end)], reference=0, channels=[LV])
    mesh = _mesh(_ball(*start), IDENTITY, np.zeros(3), 4000, smoothing=20)
    paths = motion.follow(mesh.points, mesh.faces, LV, iso=0.6)
    assert paths.shape == (2, len(mesh.points), 3)
    for phase, (center, radius) in enumerate((start, end)):
        distance = np.linalg.norm(paths[phase] - np.array(center), axis=1)
        # The surface sits a little inside the label boundary, as the meshes are made.
        assert radius - 1.0 < distance.mean() < radius
        assert distance.std() < 0.3
    assert motion.fit[1] > 0.95


def test_writes_each_moment_as_a_morph_target_offset():
    points = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0]], np.float32)
    normals = np.tile(np.array([0, 0, 1], np.float32), (3, 1))
    moments = (np.stack([points, points * 2]), np.stack([normals, normals]))
    data = write_glb([Part("left_ventricle", points, normals, np.array([[0, 1, 2]]), moments, np.array([1.0, 0.5, 0.25]))])
    magic, version, total = struct.unpack("<III", data[:12])
    assert (magic, version, total) == (0x46546C67, 2, len(data))
    length = struct.unpack("<I", data[12:16])[0]
    document = json.loads(data[20 : 20 + length])
    blob = data[20 + length + 8 :]
    mesh = document["meshes"][0]
    primitive = mesh["primitives"][0]
    assert document["nodes"][0]["name"] == "left_ventricle"
    assert len(primitive["targets"]) == 2 and mesh["weights"] == [0.0, 0.0]

    def read(index: int) -> np.ndarray:
        accessor = document["accessors"][index]
        view = document["bufferViews"][accessor["bufferView"]]
        return np.frombuffer(blob, np.float32, accessor["count"] * 3, view["byteOffset"]).reshape(-1, 3)

    second = primitive["targets"][1]["POSITION"]
    np.testing.assert_allclose(read(second), points)  # moment 1 is twice the base: its offset is the base
    assert document["accessors"][second]["max"] == [1.0, 1.0, 0.0]
    np.testing.assert_allclose(read(primitive["attributes"]["COLOR_0"])[:, 0], [1.0, 0.5, 0.25])


def test_grooves_are_less_open_than_the_rest():
    # Two overlapping balls: a waist between them, open poles at either end.
    mask = _ball((16, 24, 24), 9) | _ball((32, 24, 24), 9)
    mesh = _mesh(mask, IDENTITY, np.zeros(3), 6000, smoothing=20)
    openness = bake(mask, IDENTITY, np.zeros(3), mesh.points, mesh.normals)
    i = mesh.points[:, 0]
    waist, poles = openness[np.abs(i - 24) < 1.5], openness[(i < 9) | (i > 39)]
    assert waist.mean() < poles.mean() - 0.1


def test_tells_where_each_point_of_a_moment_came_from():
    # A ventricle shifted 3 mm along x between two moments.
    start, end = ((24, 24, 24), 9), ((27, 24, 24), 9)
    motion = Motion([_labels(start), _labels(end)], reference=0, channels=[LV])
    frames, grid = motion.sources(IDENTITY, np.zeros(3), spacing=2.0)
    nx, ny, nz = grid["size"]
    assert frames.shape == (2, nz, ny, nx, 3)
    assert np.abs(frames[0]).max() < 1e-6  # nothing has moved at the reference moment
    x, y, z = np.round((np.array(end[0]) - np.array(grid["origin_mm"])) / 2.0).astype(int)
    for offset in (-6, 0, 6):  # across the moved ventricle, its points came from 3 mm back
        np.testing.assert_allclose(frames[1, z, y, x + offset // 2], [3, 0, 0], atol=0.6)
