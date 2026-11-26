/**
 * Chord sites don't allow cross-origin requests, so their pages are fetched through the proxy that
 * vite.config.ts sets up for `npm run dev` and `npm run preview`. A static deployment has no proxy;
 * requests then fail with SourceUnavailable.
 */
export type SourceName = 'Ultimate Guitar' | 'GuitareTab' | 'GuitarTabs.cc';

export interface SheetResult {
  source: SourceName;
  title: string;
  artist: string;
  url: string;
  version?: number;
  rating?: number;
  votes?: number;
  /** Page views, for sites without ratings. */
  hits?: number;
}

export interface ChordSheet {
  title: string;
  artist: string;
  capo: number;
  /** Key as written on the sheet, e.g. "Bm". */
  key: string;
  /** Sheet text in Ultimate Guitar markup or plain chords-over-lyrics. */
  content: string;
  source: string;
  url?: string;
  version?: number;
  rating?: number;
  votes?: number;
}

export interface SongQuery {
  artist: string;
  title: string;
}

export class SourceUnavailable extends Error {
  constructor() {
    super('Chord sites can only be reached while the app runs on its own dev server (npm run dev).');
  }
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    return String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
  });

/** Text of an HTML fragment, keeping its line breaks. */
export const htmlToText = (html: string) => decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''));

/** First capture of `pattern` in `html`, as text. */
export const pick = (html: string, pattern: RegExp) => {
  const m = pattern.exec(html);
  return m ? htmlToText(m[1]).trim() : '';
};

/** "Hotel California (ver 3)" → { title: "Hotel California", version: 3 }. */
export function splitVersion(text: string) {
  const m = /\s*\((?:ver(?:sion)?\.?)\s*(\d+)\)\s*$/i.exec(text);
  return { title: m ? text.slice(0, m.index).trim() : text.trim(), version: m ? Number(m[1]) : 1 };
}

/** Fetches a page through the dev-server proxy, or the matching rewrites in vercel.json when deployed. */
export async function getHtml(path: string, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(path, { signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new SourceUnavailable();
  }
  if (res.status === 404) throw new Error('That chord sheet no longer exists.');
  if (!res.ok) throw new SourceUnavailable();
  const html = await res.text();
  // Without the proxy, the dev server or a static host answers with the app's own index.html.
  if (html.includes('<div id="root">')) throw new SourceUnavailable();
  return html;
}
