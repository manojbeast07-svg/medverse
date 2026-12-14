import { Canvas, useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

import { pick, setQuality, startingQuality, useExplorer } from "../state/store";
import { Anatomy } from "./Anatomy";
import { AirFlow } from "./AirFlow";
import { BloodFlow } from "./BloodFlow";
import { Operation } from "./Operation";
import { Build } from "./Build";
import { Capture } from "./Capture";
import { Coronary } from "./Coronary";
import { CameraRig } from "./CameraRig";
import { Driver } from "./Driver";
import { LabelTracker } from "./Labels";
import { LiveLink } from "./LiveLink";
import { Ruler } from "./Ruler";
import { Outline } from "./Outline";
import { ScanVolume } from "./ScanVolume";
import { SlicePlane } from "./SlicePlane";
import { Warmup } from "./Warmup";

const FILL = 0.55;
const SWUNG_FILL = 0.3; // of the soft fill left once the key light has swung 90 degrees or more, as in the RTX scene

/**
 * Soft studio reflections from a generated room, with no files to download, and a soft fill. The
 * fill dims as the key light swings away, so a light from the side or behind reads: the heart in
 * shadow, glowing at its edges.
 */
function StudioEnvironment() {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const swing = useExplorer((state) => state.light);
  const fill = FILL * (1 - (1 - SWUNG_FILL) * Math.min(1, Math.abs(swing) / 90));
  useEffect(() => {
    const generator = new THREE.PMREMGenerator(gl);
    const environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = environment;
    return () => {
      scene.environment = null;
      environment.dispose();
      generator.dispose();
    };
  }, [gl, scene]);
  useEffect(() => {
    scene.environmentIntensity = fill;
    invalidate();
  }, [scene, fill, invalidate]);
  return <hemisphereLight args={[0xe2f2ef, 0x2a1214, fill]} />;
}

export function Stage() {
  const model = useExplorer((state) => state.model);
  const quality = useExplorer((state) => state.quality);
  // While the RTX view covers half of it, the page's own view needs no supersampling: the CPU and
  // GPU it frees go to Omniverse on the same machine. Comparing the two draws it at full quality.
  const lighter = useExplorer((state) => state.rtx !== "off" && !state.rtxCompare);
  const native = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  return (
    <Canvas
      // Frames are drawn only when something changes: the heartbeat, the camera or a control.
      frameloop="demand"
      shadows
      // Ultra draws twice the screen's resolution in each direction: supersampling for clean
      // edges and highlights, on cards with the memory and speed for it.
      dpr={lighter && quality >= 2 ? native : quality === 3 ? 2 : quality === 2 ? [1, 2] : quality === 1 ? 1 : 0.6}
      onCreated={({ gl }) => {
        const context = gl.getContext();
        const debug = context.getExtension("WEBGL_debug_renderer_info");
        setQuality(startingQuality(debug ? String(context.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : ""));
      }}
      gl={{
        antialias: true,
        alpha: true,
        // Neutral tone mapping keeps tissue colors close to their base values.
        toneMapping: THREE.NeutralToneMapping,
        toneMappingExposure: 1.05,
        localClippingEnabled: true,
      }}
      camera={{ fov: 30, near: 5, far: 20000, up: [0, 0, 1], position: [0, 420, 70] }}
      onPointerMissed={() => {
        const { mode } = useExplorer.getState();
        if (mode === "explore") pick(null);
      }}
      aria-label="Interactive 3D heart. Drag to turn it, scroll or pinch to zoom, click a part to learn about it."
    >
      <StudioEnvironment />
      <CameraRig />
      {model && <Anatomy model={model} />}
      {model && <Coronary model={model} />}
      {model && <LabelTracker model={model} />}
      {model && <BloodFlow model={model} />}
      {model && <AirFlow model={model} />}
      {model && <Operation model={model} />}
      {model && <ScanVolume model={model} />}
      {model && <Build model={model} />}
      {model && <Outline model={model} />}
      <Capture />
      {model && <LiveLink model={model} />}
      <SlicePlane />
      <Ruler />
      <Driver />
      {model && <Warmup model={model} />}
    </Canvas>
  );
}
