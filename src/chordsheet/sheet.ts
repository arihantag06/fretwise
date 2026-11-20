import { similarity } from '../lyrics/search';
import { mod12 } from '../music/theory';

export interface SheetChunk {
  /** Chord sung from the start of this chunk, if any. */
  chord: string | null;
  text: string;
}

export type SheetLine =
  | { kind: 'section'; label: string }
  | { kind: 'blank' }
  /** A line of chords with nothing sung under it, e.g. an intro; `text` holds extras like "x2". */
  | { kind: 'chords'; parts: { chord: string | null; text: string }[] }
  /** A sung line, split where its chords change. Lines without chords have a single chunk. */
  | { kind: 'lyric'; chunks: SheetChunk[] };

/** Roots run to H, the German name for B that some sheets use. */
const CHORD = /^[A-H][#b]?(?:maj|min|m|M|dim|aug|sus|add|\+|°|ø)?\d{0,2}(?:(?:sus|add|maj|no|b|#)\d{1,2})*(?:\/[A-H][#b]?)?$/;
const englishName = (name: string) => name.replace(/^H/, 'B').replace(/\/H/, '/B');
const EXTRA = /^(?:x\d+|\d+x|\||\/|-+|\(|\)|N\.?C\.?|\.{2,}|%)$/i;
const SECTION = /^\[([^\]]{1,40})\]$/;
/** Sheet boilerplate: credits, the chord-shape legend ("Bm  224432"), tuning headers and notice boxes. */
const BOILERPLATE = [
  /^\s*(?:title|artist|song|tabbed by|transcribed by|tun[ni]+g|chords?)\s*[-:]/i,
  /^\s*chords\s*$/i,
  /^\s*[EADGB]{6}\s*$/i,
  /^\s*-{3,}\s*$/,
  /^\s*[A-H]\S*\s+[x0-9]{6}\s*$/i,
  /^\s*#/,
];

export const isChordName = (token: string) => CHORD.test(token);

interface Marked {
  text: string;
  chords: { at: number; name: string }[];
}

/** Strips [ch]…[/ch] markup, remembering the column where each chord starts. */
function readMarkup(line: string): Marked {
  const chords: Marked['chords'] = [];
  let text = '';
  const re = /\[ch\](.*?)\[\/ch\]/g;
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    text += line.slice(last, m.index);
    chords.push({ at: text.length, name: englishName(m[1].trim()) });
    text += m[1];
    last = m.index + m[0].length;
  }
  return { text: text + line.slice(last), chords };
}

/** Finds chords in a plain-text line, or returns null if it holds anything that isn't a chord. */
function readPlainChords(line: string): Marked | null {
  const chords: Marked['chords'] = [];
  const re = /\S+/g;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (isChordName(m[0])) chords.push({ at: m.index, name: englishName(m[0]) });
    else if (!EXTRA.test(m[0])) return null;
  }
  return chords.length ? { text: line, chords } : null;
}

/** True when everything but the chords is whitespace or repeat marks like "x2". */
function onlyChords(m: Marked) {
  if (!m.chords.length) return false;
  let rest = m.text;
  for (const c of [...m.chords].reverse()) rest = rest.slice(0, c.at) + ' '.repeat(c.name.length) + rest.slice(c.at + c.name.length);
  return rest.split(/\s+/).filter(Boolean).every((t) => EXTRA.test(t));
}

function chordsLine(m: Marked): SheetLine {
  const parts: { chord: string | null; text: string }[] = [];
  let cursor = 0;
  for (const c of m.chords) {
    const between = m.text.slice(cursor, c.at).trim();
    if (between) parts.push({ chord: null, text: between });
    parts.push({ chord: c.name, text: '' });
    cursor = c.at + c.name.length;
  }
  const tail = m.text.slice(cursor).trim();
  if (tail) parts.push({ chord: null, text: tail });
  return { kind: 'chords', parts };
}

/** Splits a lyric line at the columns where the chords above it start. */
function pairLine(chords: Marked['chords'], lyric: string): SheetLine {
  const chunks: SheetChunk[] = [];
  const first = chords[0].at;
  if (first > 0 && lyric.slice(0, first).trim()) chunks.push({ chord: null, text: lyric.slice(0, first) });
  chords.forEach((c, i) => {
    const from = i === 0 && !chunks.length ? 0 : c.at;
    const to = chords[i + 1]?.at ?? lyric.length;
    chunks.push({ chord: c.name, text: lyric.slice(Math.min(from, lyric.length), Math.max(from, to)) });
  });
  // Spaces at a chunk's start belong to the previous chunk, so a wrapped line starts with a word.
  for (let i = chunks.length - 1; i >= 0; i--) {
    const text = chunks[i].text;
    const leading = text.length - text.trimStart().length;
    if (!leading) continue;
    chunks[i] = { ...chunks[i], text: text.slice(leading) };
    if (i > 0) chunks[i - 1] = { ...chunks[i - 1], text: chunks[i - 1].text + text.slice(0, leading) };
  }
  return { kind: 'lyric', chunks };
}

/**
 * Parses a chord sheet: Ultimate Guitar markup ([ch]Am[/ch], [tab]…[/tab], [Verse]) or plain
 * "chords over lyrics" text, as copied from most chord sites.
 */
export function parseChordSheet(raw: string): SheetLine[] {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\[\/?tab\]/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => !BOILERPLATE.some((re) => re.test(l.replace(/\[\/?ch\]/g, ''))));
  const out: SheetLine[] = [];
  const marked = lines.map((line) => {
    const m = readMarkup(line);
    return m.chords.length ? m : readPlainChords(line) ?? m;
  });

  for (let i = 0; i < marked.length; i++) {
    const m = marked[i];
    const section = SECTION.exec(m.text.trim());
    if (!m.chords.length && section) {
      out.push({ kind: 'section', label: section[1].trim() });
    } else if (!m.text.trim()) {
      if (out.length && out[out.length - 1].kind !== 'blank') out.push({ kind: 'blank' });
    } else if (onlyChords(m)) {
      const next = marked[i + 1];
      const nextIsLyric = next && next.text.trim() && !next.chords.length && !SECTION.test(next.text.trim());
      if (nextIsLyric) {
        out.push(pairLine(m.chords, next.text));
        i++;
      } else {
        out.push(chordsLine(m));
      }
    } else {
      out.push({ kind: 'lyric', chunks: [{ chord: null, text: m.text.trim() }] });
    }
  }
  while (out.length && out[out.length - 1].kind === 'blank') out.pop();
  return out;
}

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function shiftNote(note: string, semitones: number) {
  const pc = NOTE_INDEX[note[0]] + (note[1] === '#' ? 1 : note[1] === 'b' ? -1 : 0);
  return (note[1] === 'b' ? FLAT_NAMES : SHARP_NAMES)[mod12(pc + semitones)];
}

/** Moves a chord name such as "F#m7/C#" by the given number of semitones. */
export function transposeChordName(name: string, semitones: number): string {
  if (!semitones || !isChordName(name)) return name;
  return name.replace(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/, (_, root: string, quality: string, bass?: string) =>
    `${shiftNote(root, semitones)}${quality}${bass ? `/${shiftNote(bass, semitones)}` : ''}`);
}

/** The words of a sheet line, without chords. */
export const lineText = (line: SheetLine) =>
  line.kind === 'lyric' ? line.chunks.map((c) => c.text).join('').trim() : '';

const ALIGN_LOOKAHEAD = 8;
const ALIGN_MIN_SCORE = 70;

/**
 * When each sheet line is sung, by matching its words in order against timed lyric lines.
 * Lines that can't be matched (chord-only lines, ad-libs, lyrics the sheet leaves out) get null.
 */
export function alignToLyrics(lines: SheetLine[], timed: { time: number; text: string }[]): (number | null)[] {
  let next = 0;
  return lines.map((line) => {
    const words = lineText(line);
    if (!words || next >= timed.length) return null;
    let best = -1;
    let bestScore = ALIGN_MIN_SCORE;
    for (let j = next; j < Math.min(timed.length, next + ALIGN_LOOKAHEAD); j++) {
      const score = similarity(timed[j].text, words);
      if (score > bestScore) {
        best = j;
        bestScore = score;
      }
    }
    if (best < 0) return null;
    next = best + 1;
    return timed[best].time;
  });
}
