import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { drawSlice, sliceCanvas, slicePlaneMatrix } from "../lib/slices";
import { useExplorer } from "../state/store";

/** The CT slice shown in the scan card, placed where it belongs in the body. */
export function SlicePlane() {
  const ct = useExplorer((state) => state.ct);
  const open = useExplorer((state) => state.scan.open);
  const scan3d = useExplorer((state) => state.scan3d);
  const view = useExplorer((state) => state.scan.view);
  const index = useExplorer((state) => state.scan.index[state.scan.view]);
  const point = useExplorer((state) => state.scan.point);
  // A 4D scan's slice moves with the beat; a still scan's need not redraw with it.
  const moment = useExplorer((state) => (state.ct?.motion ? state.phase : null));
  const invalidate = useThree((state) => state.invalidate);
  const mesh = useRef<THREE.Mesh>(null);
  const texture = useMemo(() => {
    const canvasTexture = new THREE.CanvasTexture(sliceCanvas());
    canvasTexture.colorSpace = THREE.SRGBColorSpace;
    return canvasTexture;
  }, []);

  useLayoutEffect(() => {
    if (!ct || !open || !mesh.current) return;
    // three.js keeps a texture's GPU size, so a new image size needs fresh storage.
    if (drawSlice(ct, view, index, moment)) texture.dispose();
    texture.needsUpdate = true;
    mesh.current.matrix.copy(slicePlaneMatrix(ct, view, index));
    mesh.current.matrixWorldNeedsUpdate = true;
    invalidate();
  }, [ct, open, view, index, moment, texture, invalidate]);

  // The point picked on the scan, where it lies in the body.
  const marker = useMemo(
    () =>
      ct && point ? new THREE.Vector3(...point).multiplyScalar(ct.spacing_mm).add(new THREE.Vector3(...ct.origin_mm)) : null,
    [ct, point],
  );

  useEffect(() => invalidate(), [open, marker, invalidate]);
  useEffect(() => () => texture.dispose(), [texture]);

  const shown = Boolean(ct && open && !scan3d);
  return (
    <>
      <mesh ref={mesh} visible={shown} matrixAutoUpdate={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={texture} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      {marker && (
        // Drawn last and through everything, so it shows inside the body.
        <group position={marker} visible={shown}>
          <mesh renderOrder={20}>
            <sphereGeometry args={[2.4, 20, 14]} />
            <meshBasicMaterial color="#f4bf55" transparent depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh renderOrder={19}>
            <sphereGeometry args={[6, 24, 16]} />
            <meshBasicMaterial color="#f4bf55" transparent opacity={0.25} depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
        </group>
      )}
    </>
  );
}
