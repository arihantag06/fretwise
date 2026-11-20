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
