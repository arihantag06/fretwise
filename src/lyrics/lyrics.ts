import type { ChordSegment } from '../audio/songAnalysis';

export interface LyricLine {
  /** Seconds from the start of the song, or null if the line hasn't been synced yet. */
  time: number | null;
  text: string;
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const METADATA_TAG = /^\[[a-z]+:.*\]$/i;

/** Parses plain text (one line per lyric line) or LRC, where lines carry [mm:ss.xx] timestamps. */
export function parseLyrics(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const source of raw.split(/\r?\n/)) {
    const line = source.trim();
    if (!line || METADATA_TAG.test(line)) continue;
    const times: number[] = [];
    const text = line
      .replace(TIME_TAG, (_, m: string, s: string) => {
        times.push(Number(m) * 60 + Number(s.replace(':', '.')));
        return '';
      })
      .trim();
    if (times.length) times.forEach((time) => lines.push({ time, text }));
    else lines.push({ time: null, text });
  }
  if (lines.some((l) => l.time !== null)) {
    return lines.filter((l) => l.time !== null).sort((a, b) => a.time! - b.time!);
  }
  return lines;
}

export const isSynced = (lines: LyricLine[]) => lines.length > 0 && lines.every((l) => l.time !== null);

const stamp = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `[${m.toString().padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
};

export const toLrc = (lines: LyricLine[]) =>
  lines.map((l) => (l.time === null ? l.text : `${stamp(l.time)}${l.text}`)).join('\n');

export const shiftLyrics = (lines: LyricLine[], seconds: number): LyricLine[] =>
  lines.map((l) => (l.time === null ? l : { ...l, time: Math.max(0, l.time + seconds) }));

export interface PlacedChord {
  chord: string;
  /** Position within the line, 0 (start) to 1 (end). */
  at: number;
  /** Index into the analysis segments, for seeking. */
  index: number;
}

export interface PlacedLine {
  time: number;
  end: number;
  text: string;
  chords: PlacedChord[];
}

/**
 * Assigns each chord change to the lyric line it falls within, positioned proportionally along the
 * line. A chord still ringing from the previous line is repeated at the start, as in printed songbooks.
 */
export function placeChords(lines: LyricLine[], segments: ChordSegment[], duration: number) {
  const timed = lines.filter((l): l is { time: number; text: string } => l.time !== null);
  const indexed = segments.map((seg, index) => ({ seg, index })).filter((x) => x.seg.chord !== null);

  const intro: PlacedChord[] = timed.length
    ? indexed.filter((x) => x.seg.start < timed[0].time).map((x) => ({ chord: x.seg.chord!, at: 0, index: x.index }))
    : [];

  const placed: PlacedLine[] = timed.map((line, i) => {
    const end = timed[i + 1]?.time ?? Math.max(duration, line.time + 1);
    const span = Math.max(0.001, end - line.time);
    const chords: PlacedChord[] = indexed
      .filter((x) => x.seg.start >= line.time && x.seg.start < end)
      .map((x) => ({ chord: x.seg.chord!, at: (x.seg.start - line.time) / span, index: x.index }));
    const ringing = indexed.find((x) => x.seg.start < line.time && x.seg.end > line.time + 0.3);
    if (ringing && !chords.some((c) => c.at < 0.12)) chords.unshift({ chord: ringing.seg.chord!, at: 0, index: ringing.index });
    return { time: line.time, end, text: line.text, chords };
  });

  return { intro, lines: placed };
}

export interface LyricWord {
  text: string;
  chords: PlacedChord[];
}

/** Splits a line into words and hangs each chord on the word nearest its position. */
export function attachToWords(text: string, chords: PlacedChord[]): LyricWord[] {
  const parts = text.split(/\s+/).filter(Boolean);
  if (!parts.length) return [{ text: '', chords }];
  const starts: number[] = [];
  let cursor = 0;
  for (const p of parts) {
    starts.push(cursor);
    cursor += p.length + 1;
  }
  const words: LyricWord[] = parts.map((p) => ({ text: p, chords: [] }));
  for (const chord of chords) {
    const pos = chord.at * Math.max(1, cursor - 1);
    let w = 0;
    while (w + 1 < starts.length && starts[w + 1] <= pos) w++;
    words[w].chords.push(chord);
  }
  return words;
}
