"""A small glTF 2.0 binary writer for the presentation's anatomy: named meshes with positions,
normals and triangles, and, for the parts that move, one morph target per moment of the beat."""

import json
import struct
from dataclasses import dataclass

import numpy as np

FLOAT, UINT32 = 5126, 5125
ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER = 34962, 34963


@dataclass
class Part:
    name: str
    points: np.ndarray  # (V, 3) scene millimetres
    normals: np.ndarray  # (V, 3)
    faces: np.ndarray  # (F, 3)
    moments: tuple[np.ndarray, np.ndarray] | None = None  # (phases, V, 3) points and normals through the beat
    openness: np.ndarray | None = None  # (V,) baked ambient occlusion, 1 = open; written as COLOR_0


def write_glb(parts: list[Part]) -> bytes:
    blob = bytearray()
    views: list[dict] = []
    accessors: list[dict] = []

    def add(array: np.ndarray, component: int, kind: str, target: int, bounds: bool = False) -> int:
        data = np.ascontiguousarray(array).tobytes()
        blob.extend(b"\0" * (-len(blob) % 4))
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        blob.extend(data)
        accessor = {"bufferView": len(views) - 1, "componentType": component, "count": len(array), "type": kind}
        if bounds:  # required for POSITION, including morph targets
            accessor["min"] = [float(v) for v in array.min(axis=0)]
            accessor["max"] = [float(v) for v in array.max(axis=0)]
        accessors.append(accessor)
        return len(accessors) - 1

    meshes = []
    for part in parts:
        points = part.points.astype(np.float32)
        normals = part.normals.astype(np.float32)
        primitive = {
            "attributes": {
                "POSITION": add(points, FLOAT, "VEC3", ARRAY_BUFFER, bounds=True),
                "NORMAL": add(normals, FLOAT, "VEC3", ARRAY_BUFFER),
            },
            "indices": add(part.faces.astype(np.uint32).ravel(), UINT32, "SCALAR", ELEMENT_ARRAY_BUFFER),
        }
        if part.openness is not None:
            grey = np.repeat(part.openness.astype(np.float32)[:, None], 3, axis=1)
            primitive["attributes"]["COLOR_0"] = add(grey, FLOAT, "VEC3", ARRAY_BUFFER)
        mesh = {"name": part.name, "primitives": [primitive]}
        if part.moments is not None:
            # Morph targets hold each moment's offsets from the base shape.
            moment_points, moment_normals = part.moments
            primitive["targets"] = [
                {
                    "POSITION": add((moment_points[p] - points).astype(np.float32), FLOAT, "VEC3", ARRAY_BUFFER, bounds=True),
                    "NORMAL": add((moment_normals[p] - normals).astype(np.float32), FLOAT, "VEC3", ARRAY_BUFFER),
                }
                for p in range(len(moment_points))
            ]
            mesh["weights"] = [0.0] * len(moment_points)
            mesh["extras"] = {"targetNames": [f"moment {p:02d}" for p in range(len(moment_points))]}
        meshes.append(mesh)

    document = {
        "asset": {"version": "2.0", "generator": "MedVerse XR"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(parts)))}],
        "nodes": [{"name": part.name, "mesh": index} for index, part in enumerate(parts)],
        "meshes": meshes,
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    text = json.dumps(document, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob.extend(b"\0" * (-len(blob) % 4))
    total = 12 + 8 + len(text) + 8 + len(blob)
    return (
        struct.pack("<III", 0x46546C67, 2, total)
        + struct.pack("<II", len(text), 0x4E4F534A)
        + text
        + struct.pack("<II", len(blob), 0x004E4942)
        + bytes(blob)
    )
