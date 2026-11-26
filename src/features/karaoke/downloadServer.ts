const KEY = 'fretwise.downloadServer';

/** Accepts what people paste ("abc.trycloudflare.com", trailing slashes) and returns an origin, or null. */
export function normalizeServer(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return url.origin;
  } catch {
    return null;
  }
}

export const getDownloadServer = () => localStorage.getItem(KEY);

export function setDownloadServer(origin: string | null) {
  if (origin) localStorage.setItem(KEY, origin);
  else localStorage.removeItem(KEY);
}

export async function pingDownloadServer(origin: string, signal?: AbortSignal): Promise<boolean> {
  const res = await fetch(`${origin}/yt-audio/ping`, { signal }).catch(() => null);
  return !!res?.ok && (await res.text()) === 'fretwise';
}

/** Our server answers with audio or a plain-text reason; anything else (a tunnel's error page, the app's HTML) isn't it. */
const fromOurServer = (res: Response) => /^(audio\/|text\/plain)/.test(res.headers.get('Content-Type') ?? '');

/**
 * Asks the saved home server first, then the app's own origin (the dev server). Returns null when
 * neither can download, e.g. on a static host with the home server off.
 */
export async function fetchYouTubeAudio(id: string): Promise<Response | null> {
  const home = getDownloadServer();
  for (const origin of home ? [home, ''] : ['']) {
    const res = await fetch(`${origin}/yt-audio?id=${id}`).catch(() => null);
    if (res && fromOurServer(res)) return res;
  }
  return null;
}
