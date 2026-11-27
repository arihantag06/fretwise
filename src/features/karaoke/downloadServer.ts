/**
 * The YouTube download server (server/ytServer.ts on Render, see render.yaml). In development the
 * Vite dev server downloads instead.
 */
const SERVER = import.meta.env.DEV ? '' : (import.meta.env.VITE_DOWNLOAD_SERVER as string | undefined) || 'https://fretwise-yt.onrender.com';

/** Free Render servers sleep when idle and take up to a minute to start, so this wakes it early. */
export function wakeDownloadServer() {
  if (SERVER) void fetch(`${SERVER}/yt-audio/ping`).catch(() => null);
}

/** Our server answers with audio or a plain-text reason; anything else (a proxy's error page, the app's HTML) isn't it. */
const fromOurServer = (res: Response) => /^(audio\/|text\/plain)/.test(res.headers.get('Content-Type') ?? '');

/** Returns null when the server can't be reached, so the song can be recorded from the tab instead. */
export async function fetchYouTubeAudio(id: string): Promise<Response | null> {
  const res = await fetch(`${SERVER}/yt-audio?id=${id}`).catch(() => null);
  return res && fromOurServer(res) ? res : null;
}
