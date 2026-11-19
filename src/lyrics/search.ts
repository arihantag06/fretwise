export interface TrackQuery {
  /** Empty when the title has no recognisable "Artist - Title" split. */
  artist: string;
  title: string;
}

const BRACKETED_JUNK = [
  /\s*[([]\s*(?:official\s*)?(?:music\s*)?(?:lyrics?\s*)?video\s*[)\]]/gi,
  /\s*[([]\s*(?:official\s*)?audio\s*[)\]]/gi,
  /\s*[([]\s*official\s*[)\]]/gi,
  /\s*[([]\s*lyrics?\s*[)\]]/gi,
  /\s*[([]\s*(?:hd|4k|hq)\s*[)\]]/gi,
  /\s*[([]\s*visuali[sz]er\s*[)\]]/gi,
  /\s*[([]\s*(?:video\s*)?oficial\s*[)\]]/gi,
  /\s*[([]\s*videoclip(?:\s*oficial)?\s*[)\]]/gi,
  /\s*[([]\s*video\s*musical\s*[)\]]/gi,
  /\s*[([]\s*(?:vid[eé]o|clip)\s*(?:officiel(?:le)?)?\s*[)\]]/gi,
  /\s*[([]\s*(?:official\s*)?(?:mv|pv|clip)\s*[)\]]/gi,
  /\s*[([]\s*(?:19|20)\d{2}\s*[)\]]/gi,
];
const TRAILING_JUNK =
  /\s+(?:official\s+music\s+video|official\s+lyric\s+video|official\s+video|official\s+audio|music\s+video|lyric\s+video|official\s+clip|video\s+oficial|videoclip(?:\s+oficial)?|official\s+mv)$/i;

/** Strips "(Official Video)", "[HD]", "Lyric Video" and similar suffixes from a song title. */
export function cleanTitle(title: string): string {
  let t = title.trim();
  for (const p of BRACKETED_JUNK) t = t.replace(p, '').trim();
  t = t.replace(TRAILING_JUNK, '').trim();
  return t || title.trim();
}

/**
 * Splits a YouTube video title or file name such as "Artist - Song (Official Video) | Label"
 * into artist and title. Falls back to "Artist: Song" when the prefix is short enough to be a name.
 */
export function parseSongTitle(raw: string): TrackQuery {
  let clean = cleanTitle(raw.replace(/_/g, ' ').replace(/\s*\|.*$/, ''));
  clean = clean.replace(/^(["'])(.*)\1$/, '$2').trim();

  const dash = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    const artist = dash[1].includes(': ') ? dash[1].slice(dash[1].lastIndexOf(': ') + 2) : dash[1];
    return { artist: artist.trim(), title: dash[2].trim() };
  }
  const colon = clean.match(/^([^:]+):\s+(.+)$/);
  if (colon && colon[1].trim().length <= 35 && colon[1].trim().split(/\s+/).length <= 5) {
    return { artist: colon[1].trim(), title: colon[2].trim() };
  }
  return { artist: '', title: clean };
}

export const formatQuery = ({ artist, title }: TrackQuery) => (artist ? `${artist} - ${title}` : title);

const FEAT = /\((feat[^)]*)\)/gi;
const tokens = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

/** 0–100 similarity from the longest common subsequence, as rapidfuzz's `ratio`. */
function ratio(a: string, b: string): number {
  if (!a.length && !b.length) return 100;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    }
    prev = row;
  }
  return (200 * prev[b.length]) / (a.length + b.length);
}

/**
 * Word-order-insensitive similarity, as rapidfuzz's `token_set_ratio`: 100 when every word of one
 * string appears in the other. "(feat. …)" is ignored unless the query mentions a feature.
 */
export function similarity(candidate: string, query: string): number {
  if (!/feat/i.test(query)) candidate = candidate.replace(FEAT, '');
  const a = new Set(tokens(candidate));
  const b = new Set(tokens(query));
  if (!a.size || !b.size) return 0;
  const common = [...a].filter((t) => b.has(t)).sort();
  const onlyA = [...a].filter((t) => !b.has(t)).sort();
  const onlyB = [...b].filter((t) => !a.has(t)).sort();
  if (common.length && (!onlyA.length || !onlyB.length)) return 100;
  const sect = common.join(' ');
  const withA = [sect, ...onlyA].filter(Boolean).join(' ');
  const withB = [sect, ...onlyB].filter(Boolean).join(' ');
  return Math.max(ratio(withA, withB), sect ? ratio(sect, withA) : 0, sect ? ratio(sect, withB) : 0);
}

export interface LyricsMatch {
  id: number;
  title: string;
  artist: string;
  album: string;
  /** Seconds. */
  duration: number;
  synced: boolean;
  /** LRC text when synced, otherwise plain lines. */
  lyrics: string;
  score: number;
}

interface LrclibTrack {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string | null;
  duration: number | null;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

const LRCLIB = 'https://lrclib.net/api/search';
const MIN_SCORE = 65;
const SYNCED_BONUS = 8;
const MAX_RESULTS = 6;

async function lrclibSearch(params: Record<string, string>, signal?: AbortSignal): Promise<LrclibTrack[]> {
  const res = await fetch(`${LRCLIB}?${new URLSearchParams(params)}`, {
    headers: { 'Lrclib-Client': 'Fretwise' },
    signal,
  });
  if (!res.ok) throw new Error(`Lyrics search failed (${res.status})`);
  return (await res.json()) as LrclibTrack[];
}

/** Penalises candidates whose length is far from the song's, since those are usually other versions. */
function durationPenalty(candidate: number | null, duration: number | undefined) {
  if (!duration || !candidate) return 0;
  return Math.min(25, Math.max(0, Math.abs(candidate - duration) - 5) / 2);
}

/**
 * Searches LRCLIB for lyrics, ranks results by how well they match the query and song length,
 * and prefers synced (LRC) lyrics over plain text.
 */
export async function searchLyrics(query: string, duration?: number, signal?: AbortSignal): Promise<LyricsMatch[]> {
  const parsed = parseSongTitle(query);
  const needle = `${parsed.artist} ${parsed.title}`.trim();
  if (!needle) return [];

  const requests = [lrclibSearch({ q: needle }, signal)];
  if (parsed.artist) requests.push(lrclibSearch({ track_name: parsed.title, artist_name: parsed.artist }, signal));
  const settled = await Promise.allSettled(requests);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  const tracks = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!tracks.length && failed) throw failed.reason;

  const seen = new Set<string>();
  return tracks
    .filter((t) => !t.instrumental && (t.syncedLyrics?.trim() || t.plainLyrics?.trim()))
    .map((t) => {
      const score = similarity(`${t.artistName} ${t.trackName}`, needle);
      const synced = Boolean(t.syncedLyrics?.trim());
      return {
        track: t,
        score,
        rank: score - durationPenalty(t.duration, duration) + (synced ? SYNCED_BONUS : 0),
        synced,
      };
    })
    .filter((x) => x.score >= MIN_SCORE)
    .sort((a, b) => b.rank - a.rank)
    .filter(({ track, synced }) => {
      const key = `${tokens(track.artistName).join(' ')}|${tokens(track.trackName).join(' ')}|${synced}`;
      if (seen.has(key) || seen.has(String(track.id))) return false;
      seen.add(key).add(String(track.id));
      return true;
    })
    .slice(0, MAX_RESULTS)
    .map(({ track, score, synced }) => ({
      id: track.id,
      title: track.trackName,
      artist: track.artistName,
      album: track.albumName ?? '',
      duration: track.duration ?? 0,
      synced,
      lyrics: (synced ? track.syncedLyrics! : track.plainLyrics!).trim(),
      score,
    }));
}
