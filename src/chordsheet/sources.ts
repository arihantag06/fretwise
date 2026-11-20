import { parseSongTitle } from '../lyrics/search';
import { type ChordSheet, type SheetResult, type SourceName, SourceUnavailable } from './common';
import { fetchGuitareTab, searchGuitareTab } from './guitareTab';
import { fetchGuitarTabsCC, searchGuitarTabsCC } from './guitarTabsCC';
import { fetchUltimateGuitar, searchUltimateGuitar } from './ultimateGuitar';

const SOURCES = [
  { name: 'Ultimate Guitar', search: searchUltimateGuitar, fetch: fetchUltimateGuitar },
  { name: 'GuitareTab', search: searchGuitareTab, fetch: fetchGuitareTab },
  { name: 'GuitarTabs.cc', search: searchGuitarTabsCC, fetch: fetchGuitarTabsCC },
] as const;

export interface SearchOutcome {
  results: SheetResult[];
  /** Sites that couldn't be searched. */
  failed: SourceName[];
}

/** Searches every chord site at once. Results stay grouped by site, best first within each. */
export async function searchChordSheets(text: string, signal?: AbortSignal): Promise<SearchOutcome> {
  const query = parseSongTitle(text);
  const settled = await Promise.allSettled(SOURCES.map((s) => s.search(query, signal)));
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const errors = settled.flatMap((r) => (r.status === 'rejected' ? [r.reason as Error] : []));
  if (errors.length === SOURCES.length) throw errors.find((e) => e instanceof SourceUnavailable) ?? errors[0];
  return {
    results: settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    failed: SOURCES.filter((_, i) => settled[i].status === 'rejected').map((s) => s.name),
  };
}

/** Loads a chord sheet from a page on any supported site. */
export async function fetchChordSheet(url: string, signal?: AbortSignal): Promise<ChordSheet> {
  for (const source of SOURCES) {
    const sheet = await source.fetch(url, signal);
    if (sheet) return sheet;
  }
  throw new Error('Paste a link to a chord sheet on Ultimate Guitar, GuitareTab or GuitarTabs.cc.');
}
