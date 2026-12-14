import { useFrame, useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";

import { useExplorer, type ExplorerState } from "../state/store";
import type { AnatomyModel } from "./anatomy";

const spot = new THREE.Vector3();

// What changes which name tags show; a tag that appears needs a frame to be placed.
const shapesTags = (state: ExplorerState, previous: ExplorerState) =>
  state.names !== previous.names ||
  state.labelKeys !== previous.labelKeys ||
  state.selected !== previous.selected ||
  state.hovered !== previous.hovered ||
  state.mode !== previous.mode ||
  state.look !== previous.look ||
  state.layers !== previous.layers ||
  state.focus !== previous.focus ||
  state.scan3d !== previous.scan3d;

/** Keeps the name tags (ui/NameTags) over their parts, by projecting each part's anchor every frame. */
export function LabelTracker({ model }: { model: AnatomyModel }) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(
    () =>
      useExplorer.subscribe((state, previous) => {
        if (shapesTags(state, previous)) invalidate();
      }),
    [invalidate],
  );

  useFrame(() => {
    const layer = document.getElementById("tags");
    if (!layer) return;
    camera.updateMatrixWorld();
    for (const tag of layer.children) {
      const part = model.parts.get((tag as HTMLElement).dataset.key ?? "");
      if (!part || !(tag instanceof HTMLElement)) continue;
      spot.copy(part.anchor.position).project(camera);
      const x = ((spot.x + 1) / 2) * size.width;
      const y = ((1 - spot.y) / 2) * size.height;
      tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      tag.style.zIndex = String(Math.round((1 - spot.z) * 10000)); // nearer tags on top
      tag.style.visibility = spot.z < 1 ? "visible" : "hidden"; // behind the camera
    }
  });

  return null;
}
