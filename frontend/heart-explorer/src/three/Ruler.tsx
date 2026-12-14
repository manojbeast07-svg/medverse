import { Html, Line } from "@react-three/drei";
import { useEffect } from "react";
import * as THREE from "three";

import { setMeasuring, useExplorer } from "../state/store";

const COLOR = "#f4bf55";
const END_MM = 1.6; // radius of the dots at the ruler's ends

/** "34.2 mm · 3.4 cm": millimetres, as the scan measures, and centimetres, as most people picture. */
export function formatLength(mm: number): string {
  return `${mm.toFixed(1)} mm · ${(mm / 10).toFixed(1)} cm`;
}

/**
 * The ruler: while measuring, clicks on the anatomy (Anatomy.tsx) place its ends, and the distance
 * between them shows halfway along, in scene millimetres. Drawn over the tissue, so it stays in
 * sight wherever its ends are. Escape puts it away.
 */
export function Ruler() {
  const measuring = useExplorer((state) => state.measuring);
  const ruler = useExplorer((state) => state.ruler);

  useEffect(() => {
    if (!measuring) return;
    const leave = (event: KeyboardEvent) => event.key === "Escape" && setMeasuring(false);
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [measuring]);

  if (!measuring || !ruler.length) return null;
  const [start, end] = ruler;
  const length = end ? new THREE.Vector3(...start).distanceTo(new THREE.Vector3(...end)) : 0;
  return (
    <group>
      {ruler.map((point, index) => (
        <mesh key={index} position={point} renderOrder={20}>
          <sphereGeometry args={[END_MM, 20, 14]} />
          <meshBasicMaterial color={COLOR} depthTest={false} transparent />
        </mesh>
      ))}
      {end && (
        <>
          <Line points={[start, end]} color={COLOR} lineWidth={2.5} depthTest={false} transparent renderOrder={20} />
          <Html
            position={start.map((value, axis) => (value + end[axis]) / 2) as [number, number, number]}
            center
            className="ruler-label"
            zIndexRange={[30, 0]}
          >
            <span id="ruler-length">{formatLength(length)}</span>
          </Html>
        </>
      )}
    </group>
  );
}
