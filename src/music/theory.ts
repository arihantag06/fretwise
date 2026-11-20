export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export type Spelling = 'sharp' | 'flat';

export const mod12 = (n: number) => ((n % 12) + 12) % 12;
export const freqToMidi = (freq: number) => 69 + 12 * Math.log2(freq / 440);
export const midiToFreq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
export const pcName = (pc: number, spelling: Spelling = 'sharp') =>
  (spelling === 'flat' ? FLAT_NAMES : NOTE_NAMES)[mod12(pc)];

/** Major keys written with flats: Db, Eb, F, Ab, Bb (and their relative minors). */
const FLAT_MAJOR_KEYS = new Set([1, 3, 5, 8, 10]);
export const keySpelling = (root: number, mode: 'major' | 'minor'): Spelling =>
  FLAT_MAJOR_KEYS.has(mod12(mode === 'major' ? root : root + 3)) ? 'flat' : 'sharp';
export const midiToName = (midi: number) => {
  const n = Math.round(midi);
  return `${pcName(n)}${Math.floor(n / 12) - 1}`;
};

export interface Tuning {
  id: string;
  name: string;
  /** MIDI note numbers, lowest string first. */
  strings: number[];
}

export const TUNINGS: Tuning[] = [
  { id: 'standard', name: 'Standard (E A D G B E)', strings: [40, 45, 50, 55, 59, 64] },
  { id: 'drop-d', name: 'Drop D (D A D G B E)', strings: [38, 45, 50, 55, 59, 64] },
  { id: 'half-down', name: 'Half step down (Eb)', strings: [39, 44, 49, 54, 58, 63] },
  { id: 'open-g', name: 'Open G (D G D G B D)', strings: [38, 43, 50, 55, 59, 62] },
  { id: 'dadgad', name: 'DADGAD', strings: [38, 45, 50, 55, 57, 62] },
];

export const STANDARD_TUNING = TUNINGS[0];

export interface ChordQuality {
  id: string;
  suffix: string;
  name: string;
  intervals: number[];
}

export const QUALITIES: ChordQuality[] = [
  { id: 'maj', suffix: '', name: 'Major', intervals: [0, 4, 7] },
  { id: 'min', suffix: 'm', name: 'Minor', intervals: [0, 3, 7] },
  { id: '7', suffix: '7', name: 'Dominant 7th', intervals: [0, 4, 7, 10] },
  { id: 'maj7', suffix: 'maj7', name: 'Major 7th', intervals: [0, 4, 7, 11] },
  { id: 'm7', suffix: 'm7', name: 'Minor 7th', intervals: [0, 3, 7, 10] },
  { id: 'sus2', suffix: 'sus2', name: 'Suspended 2nd', intervals: [0, 2, 7] },
  { id: 'sus4', suffix: 'sus4', name: 'Suspended 4th', intervals: [0, 5, 7] },
  { id: 'dim', suffix: 'dim', name: 'Diminished', intervals: [0, 3, 6] },
  { id: 'aug', suffix: 'aug', name: 'Augmented', intervals: [0, 4, 8] },
];

export const qualityById = (id: string) => QUALITIES.find((q) => q.id === id) ?? QUALITIES[0];

export interface Chord {
  root: number;
  quality: ChordQuality;
}

export const chordName = (c: Chord, spelling: Spelling = 'sharp') => `${pcName(c.root, spelling)}${c.quality.suffix}`;
export const chordKey = (c: Chord) => `${mod12(c.root)}:${c.quality.id}`;
export const chordFromKey = (key: string): Chord => {
  const [root, q] = key.split(':');
  return { root: mod12(Number(root)), quality: qualityById(q) };
};
export const chordPitchClasses = (c: Chord) => c.quality.intervals.map((i) => mod12(c.root + i));

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const notePc = (letter: string, accidental: string) => mod12(LETTER_PC[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0));

/** Written chord suffixes mapped to the nearest quality this app can voice, checked in order. */
const SUFFIX_QUALITIES: [RegExp, string][] = [
  [/^(maj|M|Δ)(7|9|11|13)/, 'maj7'],
  [/^(m|min|-)(7|9|11|13)(?!b5)/, 'm7'],
  [/^(dim|°|o|m7b5|ø)/, 'dim'],
  [/^(aug|\+)/, 'aug'],
  [/^(7|9|11|13)?sus2/, 'sus2'],
  [/^(7|9|11|13)?sus4?/, 'sus4'],
  [/^(7|9|11|13)/, '7'],
  [/^(m|min|-)(?!aj)/, 'min'],
];

/**
 * Reads a written chord name such as "F#m7", "Cadd9" or "D/F#". Extensions this app has no voicing
 * for fall back to the closest chord (add9 → major, m9 → m7). Returns null for anything else.
 */
export function chordFromName(name: string): { chord: Chord; bass?: number } | null {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(name.trim());
  if (!m) return null;
  const quality = SUFFIX_QUALITIES.find(([re]) => re.test(m[3]))?.[1] ?? 'maj';
  return {
    chord: { root: notePc(m[1], m[2]), quality: qualityById(quality) },
    bass: m[4] ? notePc(m[4], m[5]) : undefined,
  };
}
export const transposeChord = (c: Chord, semitones: number): Chord => ({ ...c, root: mod12(c.root + semitones) });

/** Fret per string, lowest string first. -1 means the string is not played. */
export type Voicing = number[];

const OPEN_VOICINGS: Record<string, Voicing[]> = {
  C: [[-1, 3, 2, 0, 1, 0]],
  A: [[-1, 0, 2, 2, 2, 0]],
  G: [[3, 2, 0, 0, 0, 3]],
  E: [[0, 2, 2, 1, 0, 0]],
  D: [[-1, -1, 0, 2, 3, 2]],
  Am: [[-1, 0, 2, 2, 1, 0]],
  Em: [[0, 2, 2, 0, 0, 0]],
  Dm: [[-1, -1, 0, 2, 3, 1]],
  A7: [[-1, 0, 2, 0, 2, 0]],
  B7: [[-1, 2, 1, 2, 0, 2]],
  C7: [[-1, 3, 2, 3, 1, 0]],
  D7: [[-1, -1, 0, 2, 1, 2]],
  E7: [[0, 2, 0, 1, 0, 0]],
  G7: [[3, 2, 0, 0, 0, 1]],
  Cmaj7: [[-1, 3, 2, 0, 0, 0]],
  Dmaj7: [[-1, -1, 0, 2, 2, 2]],
  Fmaj7: [[-1, -1, 3, 2, 1, 0]],
  Gmaj7: [[3, 2, 0, 0, 0, 2]],
  Amaj7: [[-1, 0, 2, 1, 2, 0]],
  Emaj7: [[0, 2, 1, 1, 0, 0]],
  Am7: [[-1, 0, 2, 0, 1, 0]],
  Em7: [[0, 2, 0, 0, 0, 0]],
  Dm7: [[-1, -1, 0, 2, 1, 1]],
  Asus2: [[-1, 0, 2, 2, 0, 0]],
  Dsus2: [[-1, -1, 0, 2, 3, 0]],
  Asus4: [[-1, 0, 2, 2, 3, 0]],
  Dsus4: [[-1, -1, 0, 2, 3, 3]],
  Esus4: [[0, 2, 2, 2, 0, 0]],
};

/** Movable shapes rooted on the low E string (offsets from the root fret). */
const E_SHAPES: Record<string, Voicing> = {
  maj: [0, 2, 2, 1, 0, 0],
  min: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  maj7: [0, -1, 1, 1, 0, -1],
  m7: [0, 2, 0, 0, 0, 0],
  sus4: [0, 2, 2, 2, 0, 0],
};

/** Movable shapes rooted on the A string (offsets from the root fret). */
const A_SHAPES: Record<string, Voicing> = {
  maj: [-1, 0, 2, 2, 2, 0],
  min: [-1, 0, 2, 2, 1, 0],
  '7': [-1, 0, 2, 0, 2, 0],
  maj7: [-1, 0, 2, 1, 2, 0],
  m7: [-1, 0, 2, 0, 1, 0],
  sus2: [-1, 0, 2, 2, 0, 0],
  sus4: [-1, 0, 2, 2, 3, 0],
  dim: [-1, 0, 1, 2, 1, -1],
  aug: [-1, 0, 3, 2, 2, -1],
};

const shift = (shape: Voicing, fret: number): Voicing => shape.map((f) => (f < 0 ? -1 : f + fret));

/** Playable voicings in standard tuning, easiest first. */
export function voicingsFor(c: Chord): Voicing[] {
  const result: Voicing[] = [...(OPEN_VOICINGS[chordName(c)] ?? [])];
  const e = E_SHAPES[c.quality.id];
  if (e) result.push(shift(e, mod12(c.root - 4) || 12));
  const a = A_SHAPES[c.quality.id];
  if (a) result.push(shift(a, mod12(c.root - 9) || 12));

  const seen = new Set<string>();
  return result
    .filter((v) => {
      const key = v.join(',');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => Math.max(...x) - Math.max(...y));
}

export const voicingMidi = (v: Voicing, tuning: Tuning = STANDARD_TUNING) =>
  v.flatMap((fret, i) => (fret < 0 ? [] : [tuning.strings[i] + fret]));

/** All chords across every root and quality, for search and detection. */
export const ALL_CHORDS: Chord[] = QUALITIES.flatMap((quality) =>
  NOTE_NAMES.map((_, root) => ({ root, quality })),
);
