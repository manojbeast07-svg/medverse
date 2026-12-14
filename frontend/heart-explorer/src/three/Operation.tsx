import { RoundedBox } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { OPERATIONS } from "../data/content";
import { BALLOON, burnSpot, findSpot, holdFor, SPOTS_PER_RING, useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { CLOT_AT, coronaryCurve, coronaryForLink, dyeShown, RADIUS_MM } from "./Coronary";

const UP = new THREE.Vector3(0, 0, 1);
const WIRE_PAST = 0.3; // of the artery beyond the clot the wire reaches

/** The instruments' ways in and the spots to touch, in scene millimetres, from where the parts are. */
const SPARKS = 48;
const SPARK_S = 0.22; // each spark's life
const SPARK_COLOR = new THREE.Color("#ffe66b");

/** A tube as three.js's TubeGeometry lays it out: `segments` + 1 rings of `sides` + 1 points, scene mm, flat. */
interface LinkedTube {
  name: "wire" | "atrialLead" | "ventricularLead" | "catheter" | "dye";
  at: number[];
  segments: number;
  sides: number;
}

/** What the live link sends the Omniverse app: the operation's instruments, path traced there too; null with none under way. */
export interface LinkedInstruments {
  tubes: LinkedTube[];
  pacemaker: number[] | null; // where it sits
  sleeve: { at: number[]; along: number[]; radius: number } | null; // the balloon and its stent, while inflating
  scars: number[]; // x, y, z of each
  sparks: number[]; // x, y, z and radius of each
}
export const instrumentsForLink: { value: LinkedInstruments | null } = { value: null };

const tenth = (values: ArrayLike<number>) => Array.from(values, (value) => Math.round(value * 10) / 10);
const linkedTube = (name: LinkedTube["name"], geometry: THREE.BufferGeometry): LinkedTube => {
  const { tubularSegments, radialSegments } = (geometry as THREE.TubeGeometry).parameters;
  return { name, at: tenth(geometry.getAttribute("position").array), segments: tubularSegments, sides: radialSegments };
};

/** The sparks as they are now, x, y, z and radius of each, for the live link. */
const sparksNow: number[] = [];

export interface SurgicalWays {
  pocket: THREE.Vector3; // below the left collarbone, for the pacemaker
  atrialLead: THREE.CatmullRomCurve3; // down a vein into the right atrium
  ventricularLead: THREE.CatmullRomCurve3; // on, through the tricuspid valve, to the right ventricle's tip
  catheter: THREE.Vector3[]; // up from the leg, through the right atrium, across into the left
  rings: { middle: THREE.Vector3; spots: THREE.Vector3[]; reach: number; around: { at: THREE.Vector3; from: number }[] }[]; // round the right veins, then the left, on the left atrium; how far its scars are from its middle, and the atrium's surface round it
}

/** A curve's first part, `upTo` of its way, as a curve of its own. */
class PartOf extends THREE.Curve<THREE.Vector3> {
  constructor(
    private readonly whole: THREE.Curve<THREE.Vector3>,
    private readonly upTo: number,
  ) {
    super();
  }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    return this.whole.getPoint(t * this.upTo, target);
  }
}

const tube = (curve: THREE.Curve<THREE.Vector3>, upTo: number, radius: number) =>
  new THREE.TubeGeometry(new PartOf(curve, Math.max(0.001, upTo)), Math.max(6, Math.round(80 * upTo)), radius, 8, false);

/**
 * Where the instruments go, from the parts' boxes now (the heart whole, at rest). Pacemaker leads
 * come down from under the left collarbone through the large vein above the heart into the right
 * atrium, the second on into the right ventricle's tip; the ablation catheter comes up the inferior
 * vena cava from the leg and crosses the wall between the atria. The veins from the lungs join the
 * left atrium at the back, on its right and left: the scars ring those spots.
 */
export function surgicalWays(model: AnatomyModel): SurgicalWays | null {
  const r = model.radius;
  const [ra, rv, la] = ["right_atrium", "right_ventricle", "left_atrium"].map((key) => model.boxOf([key]));
  const heart = model.boxOf([...model.parts.values()].filter((part) => part.layer === "Heart" || part.layer === "Vessels").map((part) => part.key));
  const laMesh = model.parts.get("left_atrium")?.meshes[0];
  if (!ra || !rv || !la || !heart || !laMesh) return null;
  const ribs = model.boxOf(["ribs"]) ?? heart;
  const ivc = model.boxOf(["inferior_vena_cava"]);
  const middle = (box: THREE.Box3) => box.getCenter(new THREE.Vector3());
  const size = (box: THREE.Box3) => box.getSize(new THREE.Vector3());
  const [raC, raS, rvC, rvS, laC, laS] = [middle(ra), size(ra), middle(rv), size(rv), middle(la), size(la)];
  const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // The patient's left is -x, the front +y, up +z. Below the left collarbone: halfway from the
  // chest's middle to its side, near the top of the ribs, just in front of them.
  const chest = middle(ribs);
  const pocket = at(chest.x - 0.25 * size(ribs).x, ribs.max.y + 4, ribs.max.z - 0.1 * size(ribs).z);
  const header = pocket.clone().add(at(0, 0, 21)); // where the leads plug into the pacemaker
  const vein = [header, at(chest.x - 0.12 * size(ribs).x, ribs.max.y - 0.3 * r, pocket.z + 0.05 * r), at(raC.x, raC.y, heart.max.z + 0.05 * r), at(raC.x, raC.y, ra.max.z - 0.1 * raS.z)];
  const atrialLead = new THREE.CatmullRomCurve3([...vein, at(raC.x - 0.15 * raS.x, raC.y + 0.3 * raS.y, raC.z + 0.2 * raS.z)], false, "centripetal");
  const valve = raC.clone().lerp(rvC, 0.5).add(at(0, 0, -0.1 * raS.z));
  const apex = at(rv.min.x + 0.3 * rvS.x, rvC.y + 0.25 * rvS.y, rv.min.z + 0.15 * rvS.z);
  const ventricularLead = new THREE.CatmullRomCurve3([...vein, raC, valve, rvC, apex], false, "centripetal");
  const ivcC = ivc ? middle(ivc) : at(raC.x, raC.y, ra.min.z - 0.4 * r);
  const catheter = [at(ivcC.x, ivcC.y, (ivc?.min.z ?? ra.min.z) - 0.7 * r), ivcC, at(raC.x, raC.y, ra.min.z + 0.25 * raS.z), raC, raC.clone().lerp(laC, 0.55), laC];

  // The left atrium's surface, and on it the spots round each pair of veins.
  laMesh.updateWorldMatrix(true, false);
  const position = laMesh.geometry.getAttribute("position");
  const surface = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(laMesh.matrixWorld));
  const across = (laS.x + laS.y + laS.z) / 3;
  const rings = [1, -1].map((side) => {
    // At the back, to the side (the patient's right first), a little up.
    const score = (p: THREE.Vector3) => (side * (p.x - laC.x)) / laS.x + (0.9 * (laC.y - p.y)) / laS.y + (0.3 * (p.z - laC.z)) / laS.z;
    const ringMiddle = surface.reduce((best, p) => (score(p) > score(best) ? p : best), surface[0]).clone();
    const out = ringMiddle.clone().sub(laC).normalize();
    const u = new THREE.Vector3().crossVectors(out, UP).normalize();
    const v = new THREE.Vector3().crossVectors(out, u);
    const spots = Array.from({ length: SPOTS_PER_RING }, (_, i) => {
      const angle = (2 * Math.PI * i) / SPOTS_PER_RING;
      const want = ringMiddle.clone().addScaledVector(u, 0.2 * across * Math.cos(angle)).addScaledVector(v, 0.2 * across * Math.sin(angle));
      const nearest = surface.reduce((best, p) => (p.distanceToSquared(want) < best.distanceToSquared(want) ? p : best), surface[0]);
      return nearest.clone().addScaledVector(out, 1);
    });
    // The atrium's surface by distance from the ring's middle, for the sparks that start there.
    const around = surface
      .filter((_, i) => i % 3 === 0)
      .map((at) => ({ at: at.clone().addScaledVector(out, 0.5), from: at.distanceTo(ringMiddle) }))
      .sort((a, b) => a.from - b.from);
    return { middle: ringMiddle, spots, reach: 0.2 * across, around };
  });
  return { pocket, atrialLead, ventricularLead, catheter, rings };
}

/** A spot to click: a pulsing ring facing the viewer, and round it a larger, unseen target for the pointer. */
function Spot({ at, color, onHit }: { at: THREE.Vector3; color: string; onHit: () => void }) {
  const group = useRef<THREE.Group>(null);
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  useFrame(({ clock }) => {
    if (!group.current) return;
    group.current.position.copy(at);
    group.current.quaternion.copy(camera.quaternion);
    group.current.scale.setScalar(1 + 0.18 * Math.sin(clock.elapsedTime * 5));
  });
  return (
    <group
      ref={group}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        onHit();
      }}
      onPointerOver={() => (gl.domElement.style.cursor = "pointer")}
      onPointerOut={() => (gl.domElement.style.cursor = "")}
    >
      <mesh renderOrder={30}>
        <torusGeometry args={[4.2, 0.7, 10, 36]} />
        <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.95} toneMapped={false} />
      </mesh>
      <mesh renderOrder={30}>
        <circleGeometry args={[1.4, 20]} />
        <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.9} toneMapped={false} />
      </mesh>
      <mesh>
        <sphereGeometry args={[8, 12, 10]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

/**
 * Atrial fibrillation's stray sparks: they flicker out from where the veins join the left atrium
 * and wander across it; once a ring of scars is done, its sparks stay trapped inside it.
 */
function Sparks({ ways }: { ways: SurgicalWays }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const sparks = useMemo(() => Array.from({ length: SPARKS }, (_, i) => ({ ring: i % 2, born: -1, at: new THREE.Vector3() })), []);
  const geometry = useMemo(() => new THREE.SphereGeometry(1, 8, 6), []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: SPARK_COLOR, transparent: true, depthTest: false, toneMapped: false }), []);
  const scratch = useMemo(() => ({ matrix: new THREE.Matrix4(), turn: new THREE.Quaternion(), scale: new THREE.Vector3() }), []);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  useFrame(({ clock }) => {
    if (!mesh.current) return;
    const { operation } = useExplorer.getState();
    const now = clock.elapsedTime;
    sparks.forEach((spark, i) => {
      const ring = ways.rings[spark.ring];
      const trapped = operation.burned[spark.ring].length >= SPOTS_PER_RING;
      if (now - spark.born > SPARK_S * (0.6 + 0.8 * ((i * 7) % 5) / 5)) {
        spark.born = now - Math.random() * 0.05;
        const limit = trapped ? 0.85 * ring.reach : 3.2 * ring.reach;
        const within = ring.around.findIndex((point) => point.from > limit);
        const choices = within < 0 ? ring.around.length : within;
        spark.at.copy(ring.around[Math.floor(Math.random() * Math.max(1, choices))].at);
      }
      const life = (now - spark.born) / SPARK_S;
      const size = 1.6 * Math.max(0, Math.sin(Math.PI * Math.min(1, life)));
      mesh.current!.setMatrixAt(i, scratch.matrix.compose(spark.at, scratch.turn, scratch.scale.setScalar(size)));
      sparksNow.splice(4 * i, 4, ...tenth(spark.at.toArray()), Math.round(size * 10) / 10);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[geometry, material, SPARKS]} renderOrder={31} frustumCulled={false} />;
}

/**
 * "Operate": the instruments of the operation under way, drawn over the heart as an X-ray shows
 * them (the wire, the balloon and stent, the pacemaker and its leads, the ablation catheter), the
 * spots to click, and the scars made. Holding the button pushes the instrument in, or inflates.
 */
export function Operation({ model }: { model: AnatomyModel }) {
  const id = useExplorer((state) => (state.mode === "operate" ? state.operation.id : null));
  const step = useExplorer((state) => state.operation.step);
  const learning = useExplorer((state) => state.operation.learning); // no spots to click while the disease is explained
  const burned = useExplorer((state) => state.operation.burned);
  const finding = useExplorer((state) => state.mode === "operate" && state.operation.id === "stent" && OPERATIONS.stent.steps[state.operation.step]?.task.kind === "find");
  const invalidate = useThree((state) => state.invalidate);
  const ways = useMemo(() => (id ? surgicalWays(model) : null), [model, id]);
  const wire = useRef<THREE.Mesh>(null);
  const atrial = useRef<THREE.Mesh>(null);
  const ventricular = useRef<THREE.Mesh>(null);
  const catheter = useRef<THREE.Mesh>(null);
  const balloon = useRef<THREE.Mesh>(null);
  const stent = useRef<THREE.Mesh>(null);
  const clotSpot = useRef(new THREE.Vector3());
  const tip = useRef<THREE.Vector3 | null>(null);
  const drawn = useRef({ atrial: -1, ventricular: -1, catheter: "" });
  const materials = useMemo(
    () => ({
      wire: new THREE.MeshStandardMaterial({ color: "#e8eef2", metalness: 0.9, roughness: 0.25, depthTest: false, transparent: true }),
      lead: new THREE.MeshStandardMaterial({ color: "#f2f5f7", roughness: 0.45, depthTest: false, transparent: true }),
      catheter: new THREE.MeshStandardMaterial({ color: "#3f86ff", roughness: 0.35, depthTest: false, transparent: true, emissive: "#0a2a66" }),
      balloon: new THREE.MeshStandardMaterial({ color: "#8fd0ff", roughness: 0.15, transparent: true, opacity: 0.55, depthTest: false }),
      stent: new THREE.MeshStandardMaterial({ color: "#d8e0e3", metalness: 1, roughness: 0.2, wireframe: true, depthTest: false, transparent: true }),
      scar: new THREE.MeshStandardMaterial({ color: "#6b2a10", emissive: "#ff7a1a", emissiveIntensity: 0.8, depthTest: false, transparent: true }),
    }),
    [],
  );
  const shapes = useMemo(() => ({ balloon: new THREE.CapsuleGeometry(1, 1, 6, 16), stent: new THREE.CylinderGeometry(1, 1, 1, 12, 6, true) }), []);
  useEffect(
    () => () => {
      Object.values(materials).forEach((material) => material.dispose());
      Object.values(shapes).forEach((shape) => shape.dispose());
    },
    [materials, shapes],
  );

  useFrame((_, dt) => {
    const state = useExplorer.getState();
    const { operation } = state;
    if (!id || !ways || operation.id !== id) {
      instrumentsForLink.value = null;
      return;
    }
    holdFor(dt);
    // Instruments stop X-rays: drawn white, they show dark on the X-ray screen, which inverts.
    materials.catheter.color.set(state.xray ? "#ffffff" : "#3f86ff");
    materials.catheter.emissive.set(state.xray ? "#ffffff" : "#0a2a66");
    const spec = OPERATIONS[id];
    const kindNow = spec.steps[operation.step]?.task;
    const reach = (path: string, stepOf: number) => (operation.step > stepOf ? 1 : operation.step === stepOf && kindNow?.kind === "advance" && kindNow.path === path ? operation.progress : 0);

    // The stent: the wire along the artery's course now (it moves with the beat), the balloon and stent at the clot.
    const course = coronaryCurve.value;
    const link = coronaryForLink.value;
    if (link?.clot) clotSpot.current.fromArray(link.clot);
    const wireIn = id === "stent" && operation.doneAt === null ? reach("wire", 2) : 0;
    if (wire.current) {
      wire.current.visible = wireIn > 0 && Boolean(course);
      if (wire.current.visible && course) {
        wire.current.geometry.dispose();
        wire.current.geometry = tube(course, Math.min(1, CLOT_AT + WIRE_PAST) * wireIn, 0.6);
      }
    }
    const opened = state.reopening || state.reopenedAfter !== null;
    const inflating = id === "stent" && kindNow?.kind === "inflate" && !opened && operation.pressure > 0;
    if (balloon.current && stent.current && link) {
      balloon.current.visible = stent.current.visible = inflating;
      const filled = Math.min(1, operation.pressure / 12);
      const along = new THREE.Vector3().fromArray(link.along);
      const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along);
      balloon.current.position.copy(clotSpot.current);
      balloon.current.quaternion.copy(facing);
      balloon.current.scale.set(0.6 + 1.9 * filled, 8, 0.6 + 1.9 * filled);
      stent.current.position.copy(clotSpot.current);
      stent.current.quaternion.copy(facing);
      stent.current.scale.set(0.8 + 1.8 * filled, 9, 0.8 + 1.8 * filled);
      // Over the green zone, the balloon reddens: too much.
      materials.balloon.color.set(operation.pressure > BALLOON.most ? "#ff8a80" : "#8fd0ff");
    }

    // The pacemaker's leads.
    const paces = id === "pacemaker";
    const atrialIn = paces ? reach("atrialLead", 1) : 0;
    const ventricularIn = paces ? reach("ventricularLead", 2) : 0;
    if (atrial.current && Math.abs(atrialIn - drawn.current.atrial) > 1e-4) {
      drawn.current.atrial = atrialIn;
      atrial.current.visible = atrialIn > 0;
      atrial.current.geometry.dispose();
      atrial.current.geometry = tube(ways.atrialLead, atrialIn, 1.2);
    }
    if (ventricular.current && Math.abs(ventricularIn - drawn.current.ventricular) > 1e-4) {
      drawn.current.ventricular = ventricularIn;
      ventricular.current.visible = ventricularIn > 0;
      ventricular.current.geometry.dispose();
      ventricular.current.geometry = tube(ways.ventricularLead, ventricularIn, 1.2);
    }

    // The ablation catheter, its tip moving to each spot as it is burned.
    if (catheter.current) {
      const catheterIn = id === "ablation" ? reach("catheter", 0) : 0;
      catheter.current.visible = catheterIn > 0;
      const ring = kindNow?.kind === "burn" ? kindNow.ring : operation.step >= 2 ? 1 : 0;
      const lastBurned = operation.burned[ring].at(-1);
      const want = operation.step === 0 ? null : lastBurned !== undefined ? ways.rings[ring].spots[lastBurned] : ways.rings[ring].middle;
      if (want) tip.current = tip.current ? tip.current.lerp(want, Math.min(1, dt * 6)) : want.clone();
      const key = `${catheterIn.toFixed(4)}:${tip.current?.toArray().map((value) => value.toFixed(1)).join(",") ?? ""}`;
      if (catheterIn > 0 && key !== drawn.current.catheter) {
        drawn.current.catheter = key;
        const curve = new THREE.CatmullRomCurve3([...ways.catheter, ...(tip.current ? [tip.current.clone()] : [])], false, "centripetal");
        catheter.current.geometry.dispose();
        catheter.current.geometry = tube(curve, catheterIn, 1.1);
      }
    }

    // The same instruments for the RTX view, and there the dye too, as a glowing tube down the artery.
    const tubes: LinkedTube[] = [];
    for (const [name, mesh] of [["wire", wire], ["atrialLead", atrial], ["ventricularLead", ventricular], ["catheter", catheter]] as const) {
      if (mesh.current?.visible && mesh.current.geometry.getAttribute("position")) tubes.push(linkedTube(name, mesh.current.geometry));
    }
    if (id === "stent" && course && dyeShown.left > 0.02 && dyeShown.front > 0.01) {
      const dye = tube(course, dyeShown.front, RADIUS_MM * (0.95 + 0.2 * dyeShown.left));
      tubes.push(linkedTube("dye", dye));
      dye.dispose();
    }
    instrumentsForLink.value = {
      tubes,
      pacemaker: paces && operation.step > 0 ? tenth(ways.pocket.toArray()) : null,
      sleeve:
        inflating && link
          ? { at: tenth(clotSpot.current.toArray()), along: link.along, radius: Math.round((0.8 + 1.8 * Math.min(1, operation.pressure / 12)) * 10) / 10 }
          : null,
      scars: id === "ablation" ? operation.burned.flatMap((spots, ring) => spots.flatMap((spot) => tenth(ways.rings[ring].spots[spot].toArray()))) : [],
      sparks: id === "ablation" ? sparksNow.slice() : [],
    };
    invalidate();
  });

  useEffect(() => {
    tip.current = null;
    drawn.current = { atrial: -1, ventricular: -1, catheter: "" };
  }, [id]);

  if (!id || !ways) return null;
  const ring = OPERATIONS[id].steps[step]?.task;
  return (
    <group>
      <mesh ref={wire} material={materials.wire} renderOrder={26} visible={false} />
      <mesh ref={balloon} geometry={shapes.balloon} material={materials.balloon} renderOrder={27} visible={false} />
      <mesh ref={stent} geometry={shapes.stent} material={materials.stent} renderOrder={28} visible={false} />
      {finding && <Spot at={clotSpot.current} color="#ffd25a" onHit={findSpot} />}
      {id === "pacemaker" && (
        <>
          <mesh ref={atrial} material={materials.lead} renderOrder={26} visible={false} />
          <mesh ref={ventricular} material={materials.lead} renderOrder={26} visible={false} />
          {step === 0 ? (
            !learning && <Spot at={ways.pocket} color="#ffd25a" onHit={findSpot} />
          ) : (
            // The pacemaker: a rounded titanium disc about 4 cm across, its clear header on top where the leads plug in.
            <group position={ways.pocket}>
              <mesh scale={[1, 1, 1.12]} renderOrder={25}>
                <cylinderGeometry args={[17, 17, 6, 48]} />
                <meshStandardMaterial color="#8f979d" metalness={1} roughness={0.38} />
              </mesh>
              <RoundedBox args={[16, 5, 8]} radius={2} position={[0, 0, 21]} renderOrder={25}>
                <meshStandardMaterial color="#d9eef5" transparent opacity={0.55} roughness={0.1} />
              </RoundedBox>
            </group>
          )}
        </>
      )}
      {id === "ablation" && (
        <>
          <mesh ref={catheter} material={materials.catheter} renderOrder={26} visible={false} />
          <Sparks ways={ways} />
          {ways.rings.map(({ spots }, index) =>
            spots.map((spot, at) =>
              burned[index].includes(at) ? (
                <mesh key={`${index}-${at}`} position={spot} material={materials.scar} renderOrder={29}>
                  <sphereGeometry args={[1.8, 12, 10]} />
                </mesh>
              ) : ring?.kind === "burn" && ring.ring === index ? (
                <Spot key={`${index}-${at}`} at={spot} color="#5ff0ff" onHit={() => burnSpot(index, at)} />
              ) : null,
            ),
          )}
        </>
      )}
    </group>
  );
}
