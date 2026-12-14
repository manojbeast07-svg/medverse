import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Group } from "three";

import type { CtMeta, Manifest, MotionMeta, Patient } from "./types";

const BASE64 = new Uint8Array(128);
[..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].forEach((c, i) => {
  BASE64[c.charCodeAt(0)] = i;
});

/** Decode base64 from its ASCII bytes, without building a string first. */
export function fromBase64(ascii: Uint8Array): Uint8Array {
  let length = ascii.length;
  while (length && (ascii[length - 1] === 61 || ascii[length - 1] <= 32)) length -= 1; // "=" padding, newline
  const out = new Uint8Array(Math.floor((length * 3) / 4));
  let o = 0;
  let i = 0;
  for (; i + 4 <= length; i += 4) {
    const n = (BASE64[ascii[i]] << 18) | (BASE64[ascii[i + 1]] << 12) | (BASE64[ascii[i + 2]] << 6) | BASE64[ascii[i + 3]];
    out[o++] = n >> 16;
    out[o++] = (n >> 8) & 255;
    out[o++] = n & 255;
  }
  if (length - i >= 2) {
    const n = (BASE64[ascii[i]] << 18) | (BASE64[ascii[i + 1]] << 12) | (length - i === 3 ? BASE64[ascii[i + 2]] << 6 : 0);
    out[o++] = n >> 16;
    if (length - i === 3) out[o++] = (n >> 8) & 255;
  }
  return out.subarray(0, o);
}

/**
 * The patients this page can show, from data/patients.json. A page without that list shows
 * the one presentation in data/.
 */
export async function loadPatients(): Promise<Patient[]> {
  try {
    const response = await fetch("data/patients.json");
    if (response.ok) {
      const { patients } = (await response.json()) as { patients?: Patient[] };
      if (patients?.length) return patients;
    }
  } catch {
    // No list: fall through to the single presentation.
  }
  return [{ id: "data", title: "", description: "", phases: 0, base: "data/" }];
}

/** Fetch a patient's data file. Binary data travels as base64 text of a gzip archive, which every web host serves. */
export async function fetchData(base: string, name: string, onProgress?: (fraction: number) => void): Promise<Uint8Array> {
  const response = await fetch(base + name);
  if (!response.ok || !response.body) throw new Error(`Could not load ${name} (error ${response.status}).`);
  const total = Number(response.headers.get("Content-Length")) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total && onProgress) onProgress(Math.min(1, received / total));
  }
  let bytes: Uint8Array = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (name.endsWith(".txt")) bytes = fromBase64(bytes);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function loadManifest(base: string): Promise<Manifest> {
  const response = await fetch(base + "presentation.json");
  if (!response.ok) throw new Error(`Could not load the presentation (error ${response.status}).`);
  return response.json();
}

export async function loadAnatomyScene(base: string, manifest: Manifest, onProgress: (fraction: number) => void): Promise<Group> {
  const bytes = await fetchData(base, manifest.anatomy, onProgress);
  // The model is meshopt-compressed by gltfpack.
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.slice().buffer, "");
  return gltf.scene;
}

/** Per moment, how far each point of the moving region is from where it was at the reference moment. */
export interface MotionField extends MotionMeta {
  frames: Int8Array[]; // one per moment: x, y, z per grid point, in steps of step_mm
}

export interface CtVolume extends CtMeta {
  data: Uint8Array;
  labelData: Uint8Array;
  motion?: MotionField; // a 4D scan's: the CT shown is its reference moment, moved by this
  gray: Uint8ClampedArray; // stored byte -> grey, cardiac window
  palette: [number, number, number][]; // label value -> RGB 0..255
  fills: number[]; // label value -> fill strength
}

const ctLoads = new Map<string, Promise<CtVolume>>();

/** A patient's CT and its AI labels; loaded once, on first use. */
export function loadCt(base: string, manifest: Manifest): Promise<CtVolume> {
  const cached = ctLoads.get(base);
  if (cached) return cached;
  const loading = (async () => {
    const meta = manifest.ct;
    const [data, labelData, moves] = await Promise.all([
      fetchData(base, meta.file),
      fetchData(base, meta.labels),
      manifest.motion ? fetchData(base, manifest.motion.file) : Promise.resolve(null),
    ]);
    const [nx, ny, nz] = meta.size;
    if (data.length !== nx * ny * nz || labelData.length !== data.length) throw new Error("The CT scan data is incomplete.");
    let motion: MotionField | undefined;
    if (moves && manifest.motion) {
      const [mx, my, mz] = manifest.motion.size;
      const frame = mx * my * mz * 3;
      if (moves.length !== frame * manifest.motion.phases) throw new Error("The scan's motion data is incomplete.");
      const all = new Int8Array(moves.buffer, moves.byteOffset, moves.length);
      motion = { ...manifest.motion, frames: Array.from({ length: manifest.motion.phases }, (_, p) => all.subarray(p * frame, (p + 1) * frame)) };
    }
    // Cardiac window: width 1000 HU, level 300 HU.
    const gray = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v += 1) gray[v] = ((meta.hu_min + v * meta.hu_step + 200) / 1000) * 255;
    const colorOf = (key: string) => manifest.structures.find((s) => s.key === key)?.color ?? [1, 1, 1];
    const palette: [number, number, number][] = [
      [0, 0, 0],
      ...meta.label_keys.map((key) => colorOf(key).map((c) => Math.round(c * 255)) as [number, number, number]),
    ];
    const fills = [0, ...meta.label_keys.map((key) => (key === "lungs" ? 0.1 : key === "ribs" ? 0.18 : 0.28))];
    return { ...meta, data, labelData, gray, palette, fills, motion };
  })();
  ctLoads.set(base, loading);
  loading.catch(() => ctLoads.delete(base)); // let a later attempt retry
  return loading;
}
