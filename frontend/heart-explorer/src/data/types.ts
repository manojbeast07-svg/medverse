// The files written by backend/presentation.py (see presentation.json in a presentation folder).

export type Rgb = [number, number, number];

export interface StructureInfo {
  key: string;
  name: string;
  group: string;
  color: Rgb;
  opacity: number;
  volume_ml: number;
  volumes_ml?: number[]; // one per cardiac phase, for structures that move
}

export interface VentricleFunction {
  edv_ml: number;
  esv_ml: number;
  stroke_volume_ml: number;
  ejection_fraction_percent: number;
  ed_phase: number;
  es_phase: number;
}

export interface CtMeta {
  file: string;
  labels: string;
  size: [number, number, number];
  spacing_mm: number;
  origin_mm: Rgb; // first voxel centre, scene millimetres
  hu_min: number;
  hu_step: number;
  phase: number;
  label_keys: string[]; // label value 1 is the first key
}

/** The tracked motion of a 4D scan, for moving the CT through the beat (backend/presentation.py). */
export interface MotionMeta {
  file: string;
  size: [number, number, number]; // grid along the scene axes, x fastest
  spacing_mm: number;
  origin_mm: Rgb; // first grid point, scene millimetres
  step_mm: number; // millimetres per stored unit
  phases: number;
}

export interface Manifest {
  title: string;
  description: string;
  source: string;
  model: string;
  created_at: string;
  phases: number;
  structures: StructureInfo[];
  function: Partial<Record<"left_ventricle" | "right_ventricle", VentricleFunction>>;
  anatomy: string;
  ct: CtMeta;
  motion?: MotionMeta;
}

/** An entry of data/patients.json: one presentation the page can show, and where its files are. */
export interface Patient {
  id: string;
  title: string;
  description: string;
  phases: number;
  base: string; // URL prefix of its files, ending in "/"
}
