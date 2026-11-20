import { similarity } from '../lyrics/search';
import { type ChordSheet, type SheetResult, type SongQuery, getHtml, htmlToText, splitVersion } from './common';

const HOST = 'https://www.guitartabs.cc';
const MAX_RESULTS = 4;
const MIN_ARTIST_MATCH = 70;

const ROW = /<a href="\/tabs\/[^"]+\/">([^<]+)<\/a><\/td>\s*<td><a href="(\/tabs\/[^"]+\.html)"[^>]*>([^<]+)<\/a>[\s\S]*?t_title" align="center">([^<]+)</g;

/** Reads chord sheets (not tabs) from a GuitarTabs.cc search page, keeping those by the right artist. */
export function readGuitarTabsCCResults(html: string, artist = ''): SheetResult[] {
  const results: SheetResult[] = [];
  for (const m of html.matchAll(ROW)) {
    if (m[4].trim().toLowerCase() !== 'chords') continue;
    const band = htmlToText(m[1]);
    if (artist && similarity(band, artist) < MIN_ARTIST_MATCH) continue;
    const { title, version } = splitVersion(htmlToText(m[3]).replace(/\s*\bchords\b/i, ''));
    results.push({ source: 'GuitarTabs.cc', title, artist: band, url: HOST + m[2], version });
  }
  return results.slice(0, MAX_RESULTS);
}

export async function searchGuitarTabsCC(query: SongQuery, signal?: AbortSignal): Promise<SheetResult[]> {
  const params = new URLSearchParams({ tabtype: 'any', band: query.artist, song: query.title });
  return readGuitarTabsCCResults(await getHtml(`/gtcc/search.php?${params}`, signal), query.artist);
}

/** Reads the sheet from a GuitarTabs.cc song page: the longest preformatted block. */
export function readGuitarTabsCCSheet(html: string, url: string): ChordSheet {
  const blocks = [...html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((m) => htmlToText(m[1]));
  const content = blocks.sort((a, b) => b.length - a.length)[0]?.trim();
  if (!content) throw new Error('No chords found on that page.');
  const heading = /<title>\s*(.*?) - (.*?) Chords/i.exec(html);
  return {
    title: heading ? htmlToText(heading[2]) : '',
    artist: heading ? htmlToText(heading[1]) : '',
    capo: Number(/capo\s*(?:on\s*)?(\d{1,2})/i.exec(content)?.[1] ?? 0),
    key: '',
    content,
    source: 'GuitarTabs.cc',
    url,
  };
}

/** Loads a chord sheet from a guitartabs.cc URL, or returns null for other sites. */
export async function fetchGuitarTabsCC(url: string, signal?: AbortSignal): Promise<ChordSheet | null> {
  if (!url.startsWith(HOST + '/')) return null;
  return readGuitarTabsCCSheet(await getHtml(`/gtcc${url.slice(HOST.length).split(/[?#]/)[0]}`, signal), url);
}
