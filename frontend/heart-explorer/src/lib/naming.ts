// Which parts a caption names, and when: each part's name tag pops up as the reader reaches its name.

/** A word of a line, and when it is said: seconds into the line. */
export type TimedWord = [word: string, at: number];

/** Parts named in a line, and when. */
export interface Cue {
  keys: string[];
  at: number;
}

/** Extra words that name parts in one line, as "red" or "the top rooms" do. */
export type LineNames = Record<string, string | string[]>;

// The captions' words for each part, longest first, so "left atrium" names that and not more.
const SPOKEN_PARTS: [string, string][] = [
  ["inferior vena cava", "inferior_vena_cava"],
  ["vena cava", "inferior_vena_cava"],
  ["pulmonary artery", "pulmonary_artery"],
  ["left atrium", "left_atrium"],
  ["right atrium", "right_atrium"],
  ["left ventricle", "left_ventricle"],
  ["right ventricle", "right_ventricle"],
  ["heart muscle", "myocardium"],
  ["muscle wall", "myocardium"],
  ["windpipe", "trachea"],
  ["aorta", "aorta"],
  ["lungs", "lungs"],
  ["ribs", "ribs"],
  ["heart", "heart_surface"],
];
const WORDS_PER_SECOND = 2.6; // reading pace, for a line without a recording

const plain = (word: string) => word.toLowerCase().replace(/[^a-z'-]/g, "");

/** A line's words, timed at reading pace. */
export const pacedWords = (text: string): TimedWord[] => text.split(/\s+/).map((word, index) => [word, index / WORDS_PER_SECOND]);

/**
 * The parts a line names, in order, each at the moment its name starts. "Heart" names the whole
 * heart only on its own: not in "the heart's", "the heart monitor" or "a heart attack".
 */
export function cuesOf(words: TimedWord[], names: LineNames = {}): Cue[] {
  const said = words.map(([word]) => plain(word)).filter(Boolean);
  const times = words.filter(([word]) => plain(word)).map(([, at]) => at);
  const phrases: [string[], string[]][] = [
    ...Object.entries(names).map(([phrase, keys]): [string[], string[]] => [phrase.split(" "), Array.isArray(keys) ? keys : [keys]]),
    ...SPOKEN_PARTS.map(([phrase, key]): [string[], string[]] => [phrase.split(" "), [key]]),
  ];
  const cues: Cue[] = [];
  for (let i = 0; i < said.length; i += 1) {
    const found = phrases.find(([phrase]) => phrase.every((word, j) => said[i + j] === word));
    if (!found) continue;
    const [phrase, keys] = found;
    const next = said[i + phrase.length] ?? "";
    if (phrase.join(" ") === "heart" && (["monitor", "attack", "attacks", "rate", "sounds", "'s"].includes(next) || said[i].endsWith("'s"))) continue;
    cues.push({ keys, at: times[i] });
    i += phrase.length - 1;
  }
  return cues;
}
