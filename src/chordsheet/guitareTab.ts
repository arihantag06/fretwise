import { type ChordSheet, type SheetResult, type SongQuery, getHtml, htmlToText, pick, splitVersion } from './common';

const HOST = 'https://www.guitaretab.com';
const MAX_RESULTS = 4;

const ROW = /gt-list__cell-subtitle">\s*<a [^>]*title="([^"]*)"[\s\S]*?gt-list__cell-title">\s*<a href="(\/[^"]+\.html)"[^>]*title="([^"]*)"[\s\S]*?gt-list__cell-meta">\s*([\d,]+)\s*hits/g;

/** Reads chord sheets (not tabs) from a GuitareTab search page, most viewed first. */
export function readGuitareTabResults(html: string): SheetResult[] {
  const results: SheetResult[] = [];
  for (const m of html.matchAll(ROW)) {
    const label = htmlToText(m[3]);
    if (!/\bchords\b/i.test(label)) continue;
    const { title, version } = splitVersion(label.replace(/\s*\bchords\b/i, ''));
    results.push({ source: 'GuitareTab', title, artist: htmlToText(m[1]), url: HOST + m[2], version, hits: Number(m[4].replace(/,/g, '')) });
  }
  return results.sort((a, b) => b.hits! - a.hits!).slice(0, MAX_RESULTS);
}

export async function searchGuitareTab(query: SongQuery, signal?: AbortSignal): Promise<SheetResult[]> {
  const params = new URLSearchParams({ type: 'tab', query: `${query.artist} ${query.title}`.trim() });
  return readGuitareTabResults(await getHtml(`/gte/fetch/?${params}`, signal));
}

/** Reads the sheet from a GuitareTab song page. */
export function readGuitareTabSheet(html: string, url: string): ChordSheet {
  // Each row is its own element, and a chord row often sits right against its lyric row without a line break.
  const rows = html.replace(/([^\n])(<span class="js-tab-row)/g, '$1\n$2');
  const content = pick(rows, /<pre class="js-tab-fit-to-screen">([\s\S]*?)<\/pre>/);
  if (!content) throw new Error('No chords found on that page.');
  const heading = /<title>\s*(.*?) chords(?: with lyrics)? by (.*?) for guitar/i.exec(html);
  return {
    title: heading ? htmlToText(heading[1]) : '',
    artist: heading ? htmlToText(heading[2]) : '',
    capo: Number(/capo\s*(?:on\s*)?(\d{1,2})/i.exec(content)?.[1] ?? 0),
    key: '',
    content,
    source: 'GuitareTab',
    url,
  };
}

/** Loads a chord sheet from a guitaretab.com URL, or returns null for other sites. */
export async function fetchGuitareTab(url: string, signal?: AbortSignal): Promise<ChordSheet | null> {
  if (!url.startsWith(HOST + '/')) return null;
  return readGuitareTabSheet(await getHtml(`/gte${url.slice(HOST.length).split(/[?#]/)[0]}`, signal), url);
}
