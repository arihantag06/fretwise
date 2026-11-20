import { type ChordSheet, type SheetResult, type SongQuery, SourceUnavailable, decodeEntities, getHtml } from './common';

const TAB_HOST = 'https://tabs.ultimate-guitar.com/tab/';
const MAX_RESULTS = 5;

/** The page data Ultimate Guitar embeds in its HTML as JSON in a `js-store` element. */
export function readPageData(html: string): any {
  const match = /class="js-store"\s+data-content="([^"]*)"/.exec(html);
  if (!match) throw new SourceUnavailable();
  return JSON.parse(decodeEntities(match[1])).store?.page?.data;
}

/** Chord sheets (not tabs or paid versions), most voted first. */
export async function searchUltimateGuitar(query: SongQuery, signal?: AbortSignal): Promise<SheetResult[]> {
  const params = new URLSearchParams({ search_type: 'title', value: `${query.artist} ${query.title}`.trim() });
  const data = readPageData(await getHtml(`/ug/search?${params}`, signal));
  const results: any[] = data?.results ?? [];
  return results
    .filter((r) => r.type === 'Chords' && typeof r.tab_url === 'string' && r.tab_url.startsWith(TAB_HOST))
    .map((r): SheetResult => ({
      source: 'Ultimate Guitar',
      title: r.song_name,
      artist: r.artist_name,
      url: r.tab_url,
      version: r.version ?? 1,
      rating: Number(r.rating) || 0,
      votes: r.votes ?? 0,
    }))
    .sort((a, b) => b.votes! - a.votes!)
    .slice(0, MAX_RESULTS);
}

/** Loads a chord sheet from a tabs.ultimate-guitar.com URL, or returns null for other sites. */
export async function fetchUltimateGuitar(url: string, signal?: AbortSignal): Promise<ChordSheet | null> {
  if (!url.startsWith(TAB_HOST)) return null;
  const data = readPageData(await getHtml(`/ug/tab/${url.slice(TAB_HOST.length).split(/[?#]/)[0]}`, signal));
  const content = data?.tab_view?.wiki_tab?.content;
  if (typeof content !== 'string') throw new Error('No chords found on that page.');
  const tab = data.tab ?? {};
  return {
    title: tab.song_name ?? '',
    artist: tab.artist_name ?? '',
    capo: Number(data.tab_view?.meta?.capo) || 0,
    key: tab.tonality_name ?? data.tab_view?.meta?.tonality ?? '',
    content,
    source: 'Ultimate Guitar',
    url,
    version: tab.version,
    rating: Number(tab.rating) || undefined,
    votes: tab.votes,
  };
}
