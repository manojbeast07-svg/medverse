import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { REALISTIC, type Layer, type Look } from "../data/content";
import type { CtVolume, MotionField } from "../data/loader";
import type { Manifest } from "../data/types";
import { useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { denseLimit, densityAt, labelShown } from "./volumeLook";

const STEPS = 420; // samples across the volume's diagonal

/** Density look as a 256-entry table over the stored CT bytes (linear RGB, opacity). */
function densityTable(ct: CtVolume): THREE.DataTexture {
  const data = new Uint16Array(256 * 4);
  for (let v = 0; v < 256; v += 1) {
    densityAt(ct.hu_min + v * ct.hu_step).forEach((value, channel) => {
      data[v * 4 + channel] = THREE.DataUtils.toHalfFloat(value);
    });
  }
  const texture = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Color per AI label (row 0 is unlabelled), in the current look; alpha 0 hides a structure. */
function labelPalette(ct: CtVolume, manifest: Manifest, look: Look, layers: Layer[]): THREE.DataTexture {
  const data = new Uint16Array(16 * 4);
  const color = new THREE.Color();
  ct.label_keys.forEach((key, i) => {
    const info = manifest.structures.find((structure) => structure.key === key);
    // The same colors as the model's materials, so both views match.
    const [r, g, b] = info?.color ?? [1, 1, 1];
    if (look === "real" && REALISTIC[key]) color.setHex(REALISTIC[key].color);
    else color.setRGB(r, g, b);
    [color.r, color.g, color.b, labelShown(key, info?.group, layers) ? 1 : 0].forEach((value, channel) => {
      data[(i + 1) * 4 + channel] = THREE.DataUtils.toHalfFloat(value);
    });
  });
  const texture = new THREE.DataTexture(data, 16, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.needsUpdate = true;
  return texture;
}

function volumeTexture(data: Uint8Array, [nx, ny, nz]: [number, number, number], filter: THREE.MagnificationTextureFilter) {
  const texture = new THREE.Data3DTexture(data, nx, ny, nz);
  texture.format = THREE.RedFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = filter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** One small 3D texture per moment of a 4D scan's tracked motion (signed bytes, -1..1 in the shader). */
function motionTextures(motion: MotionField): THREE.Data3DTexture[] {
  const [nx, ny, nz] = motion.size;
  const count = nx * ny * nz;
  return motion.frames.map((frame) => {
    const rgba = new Int8Array(count * 4);
    for (let v = 0; v < count; v += 1) {
      rgba[4 * v] = frame[3 * v];
      rgba[4 * v + 1] = frame[3 * v + 1];
      rgba[4 * v + 2] = frame[3 * v + 2];
    }
    const texture = new THREE.Data3DTexture(rgba, nx, ny, nz);
    texture.format = THREE.RGBAFormat;
    texture.type = THREE.ByteType;
    texture.internalFormat = "RGBA8_SNORM";
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    return texture;
  });
}

// three.js compiles these as GLSL 3.00 (so 3D textures work), translating varying and gl_FragColor.
const vertexShader = /* glsl */ `
  varying vec3 vLocal;
  void main() {
    vLocal = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Rays march front to back through a unit box (-0.5..0.5) over the CT, compositing density-based
// opacity with label-based color, lit from the viewer by the density gradient.
const fragmentShader = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  uniform sampler3D uVolume;
  uniform sampler3D uLabels;
  uniform sampler2D uDensity;
  uniform sampler2D uPalette;
  uniform vec3 uCamera;
  uniform vec4 uCut;
  uniform vec3 uTexel;
  uniform float uSteps;
  uniform float uDenseLimit;
  // A 4D scan beats: the CT stored is its reference moment, and each point of the moment shown
  // is looked up where the tracked motion says it was then.
  uniform sampler3D uMotionA;
  uniform sampler3D uMotionB;
  uniform float uMotionBlend;
  uniform float uMotionOn;
  uniform float uMotionScale; // millimetres for a stored 1.0
  uniform vec3 uMotionLow;
  uniform vec3 uMotionExtent;
  uniform vec3 uBoxLow;
  uniform vec3 uBoxExtent;
  varying vec3 vLocal;

  vec3 source(vec3 uvw) {
    if (uMotionOn < 0.5) return uvw;
    vec3 m = (uBoxLow + uvw * uBoxExtent - uMotionLow) / uMotionExtent;
    if (any(lessThan(m, vec3(0.0))) || any(greaterThan(m, vec3(1.0)))) return uvw;
    vec3 moved = mix(texture(uMotionA, m).xyz, texture(uMotionB, m).xyz, uMotionBlend) * uMotionScale;
    return uvw - moved / uBoxExtent;
  }

  vec2 hitBox(vec3 origin, vec3 direction) {
    vec3 inverse = 1.0 / direction;
    vec3 near = (vec3(-0.5) - origin) * inverse;
    vec3 far = (vec3(0.5) - origin) * inverse;
    vec3 entry = min(near, far);
    vec3 exit = max(near, far);
    return vec2(max(max(entry.x, entry.y), entry.z), min(min(exit.x, exit.y), exit.z));
  }

  float density(vec3 uvw) {
    return texture(uVolume, uvw).r;
  }

  void main() {
    vec3 direction = normalize(vLocal - uCamera);
    vec2 hit = hitBox(uCamera, direction);
    float start = max(hit.x, 0.0);
    if (hit.y <= start) discard;
    float stepSize = 1.7320508 / uSteps;
    // A per-pixel offset hides the banding of regular steps.
    float t = start + stepSize * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 2048; i++) {
      if (t > hit.y || sum.a > 0.97) break;
      vec3 p = uCamera + direction * t;
      t += stepSize;
      if (dot(uCut.xyz, p) + uCut.w < 0.0) continue; // cut away by "Look inside"
      vec3 uvw = source(p + 0.5);
      float value = density(uvw);
      float label = floor(texture(uLabels, uvw).r * 255.0 + 0.5);
      if (label < 0.5 && value > uDenseLimit) continue; // unlabelled bone, with Bones off
      vec4 tissue = texture(uDensity, vec2(value, 0.5));
      if (tissue.a < 0.0005) continue;
      if (label > 0.5) {
        vec4 tint = texture(uPalette, vec2((label + 0.5) / 16.0, 0.5));
        tissue = vec4(tint.rgb, tissue.a * tint.a);
      }
      vec3 gradient = vec3(
        density(uvw + vec3(uTexel.x, 0.0, 0.0)) - density(uvw - vec3(uTexel.x, 0.0, 0.0)),
        density(uvw + vec3(0.0, uTexel.y, 0.0)) - density(uvw - vec3(0.0, uTexel.y, 0.0)),
        density(uvw + vec3(0.0, 0.0, uTexel.z)) - density(uvw - vec3(0.0, 0.0, uTexel.z)));
      float strength = length(gradient);
      float light = strength > 0.0001 ? 0.35 + 0.65 * abs(dot(gradient / strength, direction)) : 0.6;
      sum.rgb += (1.0 - sum.a) * tissue.a * tissue.rgb * light;
      sum.a += (1.0 - sum.a) * tissue.a;
    }
    if (sum.a < 0.01) discard;
    gl_FragColor = vec4(sum.rgb / sum.a, sum.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** The CT itself in 3D, colored by the AI's labels, for the "CT in 3D" view. */
export function ScanVolume({ model }: { model: AnatomyModel }) {
  const on = useExplorer((state) => state.scan3d);
  const ct = useExplorer((state) => state.ct);
  const manifest = useExplorer((state) => state.manifest);
  const look = useExplorer((state) => state.look);
  const layers = useExplorer((state) => state.layers);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const mesh = useRef<THREE.Mesh>(null);
  const scratch = useMemo(() => ({ inverse: new THREE.Matrix4(), plane: new THREE.Plane(), camera: new THREE.Vector3() }), []);

  const volume = useMemo(() => {
    if (!ct) return null;
    return {
      density: volumeTexture(ct.data, ct.size, THREE.LinearFilter),
      labels: volumeTexture(ct.labelData, ct.size, THREE.NearestFilter),
      table: densityTable(ct),
      center: ct.origin_mm.map((origin, axis) => origin + ((ct.size[axis] - 1) / 2) * ct.spacing_mm) as [number, number, number],
      extent: ct.size.map((n) => n * ct.spacing_mm) as [number, number, number],
      motion: ct.motion ? motionTextures(ct.motion) : [],
    };
  }, [ct]);
  // The organ buttons peel the scan too: a hidden layer's structures drop out of it.
  const palette = useMemo(() => (ct && manifest ? labelPalette(ct, manifest, look, layers) : null), [ct, manifest, look, layers]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: THREE.BackSide, // so rays still start when the camera is inside the box
        transparent: true,
        depthWrite: false,
        uniforms: {
          uVolume: { value: null },
          uLabels: { value: null },
          uDensity: { value: null },
          uPalette: { value: null },
          uCamera: { value: new THREE.Vector3() },
          uCut: { value: new THREE.Vector4(0, 0, 1, 1e6) },
          uTexel: { value: new THREE.Vector3() },
          uSteps: { value: STEPS },
          uDenseLimit: { value: 2 },
          uMotionA: { value: null },
          uMotionB: { value: null },
          uMotionBlend: { value: 0 },
          uMotionOn: { value: 0 },
          uMotionScale: { value: 0 },
          uMotionLow: { value: new THREE.Vector3() },
          uMotionExtent: { value: new THREE.Vector3(1, 1, 1) },
          uBoxLow: { value: new THREE.Vector3() },
          uBoxExtent: { value: new THREE.Vector3(1, 1, 1) },
        },
      }),
    [],
  );

  useEffect(() => {
    if (!volume || !ct) return;
    material.uniforms.uVolume.value = volume.density;
    material.uniforms.uLabels.value = volume.labels;
    material.uniforms.uDensity.value = volume.table;
    material.uniforms.uTexel.value.set(1 / ct.size[0], 1 / ct.size[1], 1 / ct.size[2]);
    material.uniforms.uBoxExtent.value.fromArray(volume.extent);
    material.uniforms.uBoxLow.value.fromArray(ct.origin_mm).addScalar(-ct.spacing_mm / 2);
    const motion = ct.motion;
    material.uniforms.uMotionOn.value = motion ? 1 : 0;
    if (motion) {
      material.uniforms.uMotionScale.value = 127 * motion.step_mm;
      material.uniforms.uMotionLow.value.fromArray(motion.origin_mm).addScalar(-motion.spacing_mm / 2);
      material.uniforms.uMotionExtent.value.fromArray(motion.size).multiplyScalar(motion.spacing_mm);
    }
    invalidate();
    return () => {
      volume.density.dispose();
      volume.labels.dispose();
      volume.table.dispose();
      volume.motion.forEach((texture) => texture.dispose());
    };
  }, [volume, ct, material, invalidate]);

  useEffect(() => {
    material.uniforms.uPalette.value = palette;
    if (ct) material.uniforms.uDenseLimit.value = denseLimit(ct.hu_min, ct.hu_step, layers);
    invalidate();
    return () => palette?.dispose();
  }, [palette, ct, layers, material, invalidate]);

  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => invalidate(), [on, invalidate]);

  useFrame(() => {
    const box = mesh.current;
    if (!on || !box) return;
    // The shader works in the box's own space: bring the camera and the cut plane into it.
    box.updateMatrixWorld();
    scratch.inverse.copy(box.matrixWorld).invert();
    material.uniforms.uCamera.value.copy(scratch.camera.copy(camera.position).applyMatrix4(scratch.inverse));
    scratch.plane.copy(model.cutPlane).applyMatrix4(scratch.inverse);
    material.uniforms.uCut.value.set(scratch.plane.normal.x, scratch.plane.normal.y, scratch.plane.normal.z, scratch.plane.constant);
    // The moment of the beat, shared with the model: blend the two scanned moments around it.
    const frames = volume?.motion ?? [];
    if (frames.length) {
      const moment = model.momentNow;
      const index = Math.floor(moment) % frames.length;
      material.uniforms.uMotionA.value = frames[index];
      material.uniforms.uMotionB.value = frames[(index + 1) % frames.length];
      material.uniforms.uMotionBlend.value = moment - Math.floor(moment);
    }
  });

  if (!volume) return null;
  return (
    <mesh ref={mesh} visible={on} position={volume.center} scale={volume.extent} material={material} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
    </mesh>
  );
}
