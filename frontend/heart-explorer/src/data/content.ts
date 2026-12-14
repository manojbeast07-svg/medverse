// Words and looks for people without a medical background.

export type Layer = "Heart" | "Vessels" | "Lungs" | "Bones" | "Airway";
export type Look = "real" | "color";

export const ALL_LAYERS: Layer[] = ["Heart", "Vessels", "Lungs", "Bones", "Airway"];
export const LAYER_OF_GROUP: Record<string, Layer> = {
  Heart: "Heart",
  Vessels: "Vessels",
  Lungs: "Lungs",
  Skeleton: "Bones",
  Airway: "Airway",
};
export const CHAMBERS = ["left_atrium", "left_ventricle", "right_atrium", "right_ventricle"];
export const SURFACE_KEY = "heart_surface";
// Parts cut by "Look inside": the muscle and the context in front of it, so the chambers show whole.
export const CUT_PARTS = new Set([SURFACE_KEY, "myocardium", "lungs", "ribs"]);

export const INFO: Record<string, { name: string; text: string }> = {
  heart_surface: { name: "Whole heart", text: "A muscular pump about the size of a fist. It beats around 100,000 times a day." },
  left_ventricle: { name: "Left ventricle", text: "The strongest chamber. It pumps oxygen-rich blood into the aorta and on to the whole body." },
  right_ventricle: { name: "Right ventricle", text: "Pumps oxygen-poor blood to the lungs, where it picks up fresh oxygen." },
  left_atrium: { name: "Left atrium", text: "Collects oxygen-rich blood coming back from the lungs and passes it to the left ventricle." },
  right_atrium: { name: "Right atrium", text: "Collects oxygen-poor blood coming back from the body and passes it to the right ventricle." },
  myocardium: { name: "Heart muscle", text: "The thick muscle wall of the left ventricle. Its squeeze is what pushes the blood out." },
  aorta: { name: "Aorta", text: "The body's main artery. It carries oxygen-rich blood from the heart to every organ." },
  pulmonary_artery: { name: "Pulmonary artery", text: "Carries blood from the heart to the lungs to collect oxygen." },
  inferior_vena_cava: { name: "Inferior vena cava", text: "A large vein that brings blood back to the heart from the lower body." },
  lungs: { name: "Lungs", text: "Where the blood picks up oxygen. They wrap around the heart on both sides." },
  ribs: { name: "Ribs", text: "The rib cage protects the heart and lungs." },
  spine: { name: "Spine", text: "The backbone, running behind the heart." },
  trachea: { name: "Windpipe", text: "Carries air down to the lungs." },
  esophagus: { name: "Food pipe", text: "Carries food down to the stomach. It runs just behind the heart." },
};

export interface TissueSpec {
  color: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenColor?: number;
  sheenRoughness?: number;
  opacity?: number;
}

// The realistic look. Blood pools are blood: bright red when oxygen-rich, darker when not.
export const REALISTIC: Record<string, TissueSpec> = {
  heart_surface: { color: 0x7c1c17, roughness: 0.36, clearcoat: 0.9, clearcoatRoughness: 0.14, sheen: 0.7, sheenColor: 0xff6650, sheenRoughness: 0.45 },
  myocardium: { color: 0x8e2722, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.22, sheen: 0.5, sheenColor: 0xff7560 },
  left_ventricle: { color: 0xb3141d, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 },
  left_atrium: { color: 0xb81d22, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 },
  right_ventricle: { color: 0x60101d, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 },
  right_atrium: { color: 0x691623, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 },
  aorta: { color: 0xd9a091, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.2, sheen: 0.3, sheenColor: 0xffc2b0 },
  pulmonary_artery: { color: 0xcc918b, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.2, sheen: 0.3, sheenColor: 0xffc2b0 },
  inferior_vena_cava: { color: 0x6c3449, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.2 },
  trachea: { color: 0xe4d1c1, roughness: 0.58, clearcoat: 0.25 },
  esophagus: { color: 0xc7856f, roughness: 0.48, clearcoat: 0.35 },
  lungs: { color: 0xe39b98, roughness: 0.85, opacity: 0.16 },
  ribs: { color: 0xf1e8d8, roughness: 0.55, clearcoat: 0.15, opacity: 0.24 },
  spine: { color: 0xece1cd, roughness: 0.58, clearcoat: 0.1 },
};

// Three questions that follow the tour's journey: into the heart from the lungs, out to the body,
// and back to the lungs.
export const QUIZ = [
  { question: "Click the chamber where oxygen-rich blood from the lungs comes into the heart.", answer: "left_atrium" },
  { question: "Click the chamber that pumps blood out to the whole body.", answer: "left_ventricle" },
  { question: "Click the vessel that carries oxygen-poor blood to the lungs.", answer: "pulmonary_artery" },
];

const BONES = new Set(["ribs", "spine"]);

/**
 * What the scan shows at a point, in everyday words, from its CT value (Hounsfield units) and
 * the part the AI found there. Dye in the blood and bone are both bright; the AI tells them apart.
 */
export function tissueWord(hu: number, key: string | null): string {
  if (hu < -400) return "air";
  if (hu < -50) return "fat";
  if (hu < 150) return "muscle or other soft tissue";
  if (key && BONES.has(key)) return "bone";
  if (hu < 700) return "blood made bright by contrast dye";
  return "bone or calcium";
}

export function plainName(key: string, fallback = key): string {
  return INFO[key]?.name ?? fallback;
}

/** A volume as an everyday amount: teaspoons, tablespoons, cups or liters. */
export function analogy(ml: number): string {
  if (ml < 15) {
    const teaspoons = Math.max(1, Math.round(ml / 5));
    return `${teaspoons} teaspoon${teaspoons > 1 ? "s" : ""}`;
  }
  if (ml < 60) return `${Math.round(ml / 15)} tablespoons`;
  if (ml < 700) {
    const quarters = Math.max(1, Math.round(ml / 60));
    const whole = Math.floor(quarters / 4);
    const part = ["", "¼", "½", "¾"][quarters % 4];
    if (!whole) return `${part} of a cup`;
    return `${whole}${part ? ` ${part}` : ""} cup${quarters > 4 ? "s" : ""}`;
  }
  return `${(ml / 1000).toFixed(1)} liters`;
}

// "What if?": the scanned heart beating as it would with a common problem, to explain the idea.
// Squeeze is how far each moving part goes through the scan's own beat (1 as scanned, parts not
// named move as scanned); a heart that squeezes weakly stays near its fullest shape.
export type Condition = "scanned" | "weak" | "racing" | "slow" | "irregular" | "paced" | "arrest" | "attack";

export interface ConditionSpec {
  label: string;
  title: string;
  text: string;
  bpm: number; // the average, for an irregular rhythm
  squeeze: Partial<Record<string, number>>;
  // Other than the steady beat: "irregular", beats at random intervals without the upper chambers'
  // squeeze; "paced", a beat whenever the viewer taps, as a pacemaker sets it off; "quivering",
  // no beat at all, the muscle twitching in chaos (ventricular fibrillation).
  rhythm?: Rhythm;
  infarct?: boolean; // a blocked artery: a patch of the main pump's wall stops moving, and the ECG shows it
  vitals: Vitals; // the bedside monitor's numbers
}

/** A bedside monitor's numbers: blood pressure (mmHg, systolic over diastolic) and oxygen saturation (%). */
export interface Vitals {
  systolic: number;
  diastolic: number;
  oxygen: number;
}
export type Rhythm = "steady" | "irregular" | "paced" | "quivering";

export const CONDITIONS: Record<Condition, ConditionSpec> = {
  scanned: {
    label: "As scanned",
    title: "The heart as it was scanned",
    text: "This is how this heart moved inside the scanner. Pick a problem to see how it would change the beat.",
    bpm: 60,
    squeeze: {},
    vitals: { systolic: 118, diastolic: 76, oxygen: 98 },
  },
  weak: {
    label: "Weak pump",
    title: "A weak pump",
    text: "In heart failure the muscle squeezes weakly. Less blood leaves with each beat, so the heart beats faster to try to keep up.",
    bpm: 90,
    squeeze: { left_ventricle: 0.4, right_ventricle: 0.45, myocardium: 0.4, heart_surface: 0.5, aorta: 0.5, pulmonary_artery: 0.5 },
    vitals: { systolic: 92, diastolic: 64, oxygen: 94 },
  },
  racing: {
    label: "Racing",
    title: "A racing heart",
    text: "During hard exercise, or a fright, the heart can beat 150 times a minute or more, sending far more blood around the body each minute.",
    bpm: 150,
    squeeze: {},
    vitals: { systolic: 138, diastolic: 82, oxygen: 97 },
  },
  slow: {
    label: "Slow",
    title: "A slow heart",
    text: "A heart beating fewer than 50 times a minute. That is normal for some trained athletes; for others it can mean tiredness or fainting.",
    bpm: 40,
    squeeze: {},
    vitals: { systolic: 106, diastolic: 64, oxygen: 97 },
  },
  irregular: {
    label: "Irregular",
    title: "An irregular rhythm",
    text: "In atrial fibrillation the upper chambers quiver instead of squeezing, and the beats come at random. On the monitor, the small wave before each spike is gone and the spikes come unevenly.",
    bpm: 100,
    squeeze: { left_atrium: 0.15, right_atrium: 0.15, left_ventricle: 0.85, right_ventricle: 0.85, myocardium: 0.85 },
    rhythm: "irregular",
    vitals: { systolic: 112, diastolic: 72, oxygen: 96 },
  },
  paced: {
    label: "Pacemaker",
    title: "You are the pacemaker",
    text: "The heart now waits for you. Tap the heart, the Beat button or T, and each tap sets off a beat, as a pacemaker's tiny electrical pulses do. Can you keep a steady 60 to 100 a minute?",
    bpm: 70,
    squeeze: {},
    rhythm: "paced",
    vitals: { systolic: 112, diastolic: 72, oxygen: 97 },
  },
  arrest: {
    label: "Heart stops",
    title: "Cardiac arrest: save this heart",
    text: "The heart's electrical signals have turned to chaos. The muscle quivers instead of pumping, and the blood stops. Push on the chest to do CPR and keep the blood moving, then Shock to reset the rhythm, as a defibrillator does.",
    bpm: 60,
    squeeze: { left_ventricle: 0.06, right_ventricle: 0.06, myocardium: 0.06, heart_surface: 0.06, left_atrium: 0.06, right_atrium: 0.06, aorta: 0.1, pulmonary_artery: 0.1 },
    rhythm: "quivering",
    vitals: { systolic: 0, diastolic: 0, oxygen: 0 }, // no pulse for the monitor to find
  },
  attack: {
    label: "Heart attack",
    title: "A heart attack: time is muscle",
    text: "A clot has blocked the artery feeding the front of the heart. Starved of oxygen, that patch of muscle darkens and stops moving while the rest beats on, and the monitor shows the tell-tale raised line after each spike. Open the artery before more muscle is lost.",
    bpm: 95,
    squeeze: { left_ventricle: 0.7, myocardium: 0.8 },
    infarct: true,
    vitals: { systolic: 102, diastolic: 70, oxygen: 95 },
  },
};

/** How a viewer's chest compressions compare with the 100 to 120 a minute CPR needs, in plain words. */
export function pushWord(rate: number | null, pushes: number): string {
  if (rate === null) return pushes ? "Keep pushing" : "Push hard and fast in the middle of the chest";
  if (rate < 100) return "Push faster: aim for 100 to 120 a minute";
  if (rate <= 120) return "Good pace: keep going";
  return "A little slower: 100 to 120 a minute";
}

// "Oxygen": which blood carries oxygen. Oxygen-poor blood comes back from the body into the right
// side of the heart, which pumps it to the lungs through the pulmonary artery (an artery, yet
// oxygen-poor). It comes back oxygen-rich into the left side, which pumps it to the body through the
// aorta. Doctors draw it blue and red; really it is dark red and bright red.
export const OXYGEN_POOR_PARTS = ["inferior_vena_cava", "right_atrium", "right_ventricle", "pulmonary_artery"];
export const OXYGEN_RICH_PARTS = ["left_atrium", "left_ventricle", "aorta"];
export const OXYGEN_COLORS = {
  teaching: { rich: 0xe8262f, poor: 0x2f66ea },
  true: { rich: 0xd51a22, poor: 0x4c0a1a },
};
export type OxygenColors = keyof typeof OXYGEN_COLORS;

/** Whether a part carries oxygen-rich or oxygen-poor blood, or neither. */
export function oxygenOf(key: string): "rich" | "poor" | null {
  if (OXYGEN_RICH_PARTS.includes(key)) return "rich";
  if (OXYGEN_POOR_PARTS.includes(key)) return "poor";
  return null;
}

// "Ride along": what happens to a blood cell on each stretch of its loop (see bloodRoute), and the
// part it is in. The loop runs from the body through the right heart, the lungs, the left heart and
// the aorta back to the body.
export const RIDE_STOPS: { part: string; title: string; text: string }[] = [
  {
    part: "inferior_vena_cava",
    title: "Back from the body",
    text: "Your blood cell has given its oxygen to the body and turned dark. It rides up a large vein, the inferior vena cava, back to the heart.",
  },
  { part: "right_atrium", title: "Into the right atrium", text: "It pours into the right atrium, the room that collects blood coming back from the body." },
  { part: "right_ventricle", title: "Through a valve", text: "A one-way valve lets it down into the right ventricle, which squeezes to send it on." },
  { part: "pulmonary_artery", title: "Pumped toward the lungs", text: "The squeeze pushes it up the pulmonary artery. Unusually for an artery, this one carries oxygen-poor blood." },
  { part: "lungs", title: "In the lungs", text: "In tiny vessels around the air sacs it lets go of carbon dioxide and picks up fresh oxygen, turning bright red." },
  { part: "left_atrium", title: "Back to the heart", text: "Full of oxygen, it returns to the left atrium, which collects the blood coming back from the lungs." },
  { part: "left_ventricle", title: "Into the main pump", text: "It drops into the left ventricle, the heart's strongest chamber, and waits for the next squeeze." },
  { part: "aorta", title: "Launched into the aorta", text: "The squeeze fires it out of the heart into the aorta, at about a meter a second." },
  { part: "aorta", title: "Down the body's main artery", text: "The aorta arches over the heart and runs down the body, branching off to every organ." },
  {
    part: "inferior_vena_cava",
    title: "Around the body",
    text: "Through ever smaller vessels it hands its oxygen to the body's cells. The whole trip takes about a minute.",
  },
];

// "Operate": three operations for three of What if?'s problems, each done step by step on the
// model: the card says what to do, the viewer does it, and the heart monitor shows it working.
export type OperationId = "stent" | "pacemaker" | "ablation";

/**
 * What the viewer does in a step: click a marked spot, hold to push an instrument along, hold to
 * inflate a balloon, click every glowing spot, or press a button (to inject X-ray dye, or start pacing).
 */
export type OperationTask =
  | { kind: "find"; spot: "clot" | "pocket" }
  | { kind: "advance"; path: "wire" | "atrialLead" | "ventricularLead" | "catheter" }
  | { kind: "inflate" }
  | { kind: "burn"; ring: 0 | 1 }
  | { kind: "switch"; button: string; does: "dye" | "pace" };

export interface OperationStep {
  title: string;
  say: string; // what the card asks for
  done: string; // what the card says once it is done
  task: OperationTask;
}

/** A part of a disease's story, before its operation: a heading, and what the card says. */
export interface Lesson {
  title: string;
  text: string;
}

export interface OperationSpec {
  condition: Condition; // the heart's problem before the operation
  disease: string;
  name: string; // the operation's
  about: string; // the problem and the operation, in a sentence each
  body: Lesson[]; // what goes wrong, what happens in the body, why it matters, and how the operation helps
  outcome: string; // the card's last word, once done
  steps: OperationStep[];
}

export const OPERATIONS: Record<OperationId, OperationSpec> = {
  stent: {
    condition: "attack",
    disease: "Heart attack",
    name: "Angioplasty and stent",
    about: "A clot has blocked an artery on the heart's surface, and the muscle beyond it is starving. Open the artery before the damage spreads.",
    body: [
      {
        title: "What goes wrong",
        text: "Over many years, fatty plaque builds up inside the arteries that feed the heart muscle. When a plaque cracks, a blood clot forms on it, and suddenly blocks the artery.",
      },
      {
        title: "What happens in the body",
        text: "The muscle beyond the clot gets no oxygen. It hurts: a crushing chest pain that can spread to the arm, neck or jaw, with sweating, sickness and breathlessness. Starved, that patch of muscle stops squeezing, and the heart monitor shows a raised line after each beat.",
      },
      {
        title: "Why it is urgent",
        text: "Every minute, more muscle dies. After about half an hour it starts to scar, and scarred muscle never squeezes again. A large heart attack can leave the heart weak for good, or set off a dangerous rhythm.",
      },
      {
        title: "How the operation helps",
        text: "Opening the artery within the first hours, with a balloon and a stent, brings the blood back, and saves the muscle that is still alive.",
      },
    ],
    outcome: "The artery is open and held open by the stent. Blood reaches the starved muscle again, and the heart monitor's raised line has settled.",
    steps: [
      {
        title: "See inside the artery",
        say: "Doctors first inject a dye that shows up on X-ray, to see inside the arteries. Press the button to inject it.",
        done: "The dye flows down the artery, and stops dead at the clot.",
        task: { kind: "switch", button: "Inject dye", does: "dye" },
      },
      {
        title: "Find the blockage",
        say: "Click the spot where the dye stops: that is the clot.",
        done: "There it is. Beyond the clot, no blood gets through.",
        task: { kind: "find", spot: "clot" },
      },
      {
        title: "Thread the wire",
        say: "Thread a thin wire into the artery and past the clot. Press and hold to push it in.",
        done: "The wire is across the blockage. Everything else will slide in along it.",
        task: { kind: "advance", path: "wire" },
      },
      {
        title: "Inflate the balloon",
        say: "Slide a tiny balloon wrapped in a mesh tube, called a stent, to the clot. Hold to inflate it, and let go in the green zone.",
        done: "The balloon has squashed the clot and opened the stent.",
        task: { kind: "inflate" },
      },
      {
        title: "Check the flow",
        say: "Inject the dye again, to check that the artery is open.",
        done: "The dye now runs all the way down. Blood reaches the starved muscle again.",
        task: { kind: "switch", button: "Inject dye", does: "dye" },
      },
    ],
  },
  pacemaker: {
    condition: "slow",
    disease: "Slow heartbeat",
    name: "Fitting a pacemaker",
    about: "The heart's own electrical signal gets blocked on its way down, so it beats only 40 times a minute. Fit a pacemaker to keep it steady.",
    body: [
      {
        title: "What goes wrong",
        text: "Each heartbeat starts as a tiny electrical signal from the heart's own pacemaker, at the top of the right atrium. It travels down through a junction to the ventricles. In heart block, often as the heart's wiring ages, the signal is held up or stopped on the way.",
      },
      {
        title: "What happens in the body",
        text: "The ventricles fall back on their own slow rhythm, around 40 beats a minute or fewer. Too little blood reaches the brain and muscles: the person feels tired, dizzy and breathless, and may faint.",
      },
      {
        title: "Why it matters",
        text: "Fainting can come without warning, and cause falls and injuries. If the backup rhythm fails, the heart can stop.",
      },
      {
        title: "How the operation helps",
        text: "A pacemaker watches every beat. Whenever the heart's own signal doesn't come through, it sends a tiny pulse down its lead, and the heart beats.",
      },
    ],
    outcome: "The pacemaker watches every beat and sends a tiny signal whenever the heart is too slow. It now beats a steady 70 times a minute.",
    steps: [
      {
        title: "Make a small pocket",
        say: "First, make a small pocket under the skin, below the left collarbone. Click the marked spot.",
        done: "The pocket is ready for the pacemaker.",
        task: { kind: "find", spot: "pocket" },
      },
      {
        title: "Lead into the right atrium",
        say: "Guide the first wire, called a lead, down a vein into the right atrium. Hold to push it in.",
        done: "The first lead is in the right atrium.",
        task: { kind: "advance", path: "atrialLead" },
      },
      {
        title: "Lead into the right ventricle",
        say: "Guide the second lead through the valve, into the right ventricle. Hold to push it in.",
        done: "The second lead rests at the tip of the right ventricle.",
        task: { kind: "advance", path: "ventricularLead" },
      },
      {
        title: "Switch it on",
        say: "Connect both leads to the pacemaker, and switch it on.",
        done: "Pacing. Watch the heart rate on the monitor.",
        task: { kind: "switch", button: "Start pacing", does: "pace" },
      },
    ],
  },
  ablation: {
    condition: "irregular",
    disease: "Irregular heartbeat",
    name: "Catheter ablation",
    about: "Stray electrical sparks from the veins entering the left atrium make the heart beat unevenly. Burn rings of tiny scars to block them in.",
    body: [
      {
        title: "What goes wrong",
        text: "Stray electrical sparks, most often from where the veins from the lungs join the left atrium, flood the upper chambers with chaotic signals.",
      },
      {
        title: "What happens in the body",
        text: "Instead of squeezing, the atria quiver, three hundred or more times a minute. Signals reach the ventricles at random, so the pulse is irregular and often fast: the person feels a fluttering heart, breathlessness and tiredness.",
      },
      {
        title: "Why it matters",
        text: "Blood pools in the quivering left atrium, and can form clots. A clot carried to the brain causes a stroke: this rhythm makes a stroke about five times more likely. Left fast for years, it can also wear the heart out.",
      },
      {
        title: "How the operation helps",
        text: "Ablation rings the vein openings with tiny scars that the stray sparks can't cross, so the heart's own steady signal takes charge again. Medicines that prevent clots are often given too.",
      },
    ],
    outcome: "Both pairs of veins are ringed with scars, so their stray signals can no longer reach the heart. The rhythm is steady again.",
    steps: [
      {
        title: "Reach the left atrium",
        say: "Guide a thin tube, called a catheter, up a vein from the leg, through the right atrium and across into the left atrium. Hold to push it in.",
        done: "The catheter is in the left atrium.",
        task: { kind: "advance", path: "catheter" },
      },
      {
        title: "Ring the right veins",
        say: "Heat the catheter's tip, and touch each glowing spot around the veins on the right to make a tiny scar. Click every spot.",
        done: "The right veins are ringed: their sparks are trapped inside.",
        task: { kind: "burn", ring: 0 },
      },
      {
        title: "Ring the left veins",
        say: "Now the veins on the left. Click every glowing spot.",
        done: "Both rings are done. The stray signals are blocked in, and the rhythm settles.",
        task: { kind: "burn", ring: 1 },
      },
    ],
  },
};

/** Where the light has swung to, in words. */
export function lightWord(degrees: number): string {
  if (degrees === 0) return "studio";
  if (Math.abs(degrees) >= 150) return "from behind";
  return `${Math.abs(degrees)}° ${degrees < 0 ? "left" : "right"}`;
}

/** How a viewer's tapping compares with a heart at rest, in plain words. */
export function paceWord(rate: number | null): string {
  if (rate === null) return "Waiting for your first beats";
  if (rate < 50) return "Too slow: a body would feel faint";
  if (rate <= 100) return "A healthy resting pace";
  if (rate <= 150) return "Fast, as during exercise";
  return "Faster than a heart can fill";
}
export const ALL_CONDITIONS = Object.keys(CONDITIONS) as Condition[];
