/**
 * AI karaoke tracks kept in Cache Storage, so opening a song again skips the separation. Keyed by a
 * hash of the song file; only the newest few are kept, since each takes ~10 MB per minute of audio.
 */
const CACHE = 'fretwise-karaoke';
const MAX_SONGS = 8;
const keyFor = (hash: string) => `/karaoke-cache/mdx-hq3/${hash}`;

export async function songHash(data: ArrayBuffer): Promise<string | null> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** The instrumental's two channels, or null when this song hasn't been separated here before. */
export async function loadInstrumental(hash: string, length: number): Promise<[Float32Array, Float32Array] | null> {
  try {
    const res = await (await caches.open(CACHE)).match(keyFor(hash));
    if (!res) return null;
    const samples = new Float32Array(await res.arrayBuffer());
    if (samples.length !== 2 * length) return null;
    return [samples.subarray(0, length), samples.subarray(length)];
  } catch {
    return null;
  }
}

export async function saveInstrumental(hash: string, left: Float32Array, right: Float32Array) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(keyFor(hash), new Response(new Blob([left as Float32Array<ArrayBuffer>, right as Float32Array<ArrayBuffer>])));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_SONGS)).map((key) => cache.delete(key)));
  } catch {
    // Storage full or unavailable: the song is separated again next time.
  }
}
