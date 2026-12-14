import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

import { useExplorer } from "../state/store";
import type { AnatomyModel, Part } from "./anatomy";
import { ghostMaterial } from "./ghost";

const COLOR = new THREE.Color(0xbff3e8);

/**
 * The beating parts at their fullest, as glowing outlines around the model: the gap that opens
 * between outline and heart shows how far it squeezes with each beat.
 */
export function Outline({ model }: { model: AnatomyModel }) {
  const on = useExplorer((state) => state.outline && state.mode !== "build");
  const invalidate = useThree((state) => state.invalidate);
  const outlines = useRef<{ mesh: THREE.Mesh; part: Part }[]>([]);

  useEffect(() => {
    if (!on || !model.smooth) return;
    const material = ghostMaterial(COLOR);
    material.uniforms.uOpacity.value = 0.45;
    const made: { mesh: THREE.Mesh; part: Part }[] = [];
    for (const part of model.parts.values()) {
      for (const source of part.morphs) {
        // The stored meshes rest at the reference moment, the fullest: no morphing is that shape.
        const mesh = new THREE.Mesh(source.geometry, material);
        mesh.updateMorphTargets();
        source.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(source.matrix);
        mesh.raycast = () => undefined; // outlines are not for clicking
        mesh.renderOrder = 3;
        source.parent?.add(mesh); // moves with its part when the heart is taken apart
        made.push({ mesh, part });
      }
    }
    outlines.current = made;
    invalidate();
    return () => {
      for (const { mesh } of made) mesh.removeFromParent();
      outlines.current = [];
      material.dispose();
      invalidate();
    };
  }, [on, model, invalidate]);

  useFrame(() => {
    // Only around solid parts: a see-through one's outline would only clutter the view.
    const look = useExplorer.getState().look;
    for (const { mesh, part } of outlines.current) mesh.visible = part.materials[look].opacity >= 0.5;
  });

  return null;
}
