/**
 * Vocal removal on a free, public Hugging Face Space (a GPU server running the same MDX-Net model
 * the app runs locally), for phones that run out of memory doing it on the device.
 * https://huggingface.co/spaces/TheStinger/UVR5_UI
 */
const SPACE = 'https://thestinger-uvr5-ui.hf.space';
const ENDPOINT = `${SPACE}/gradio_api/call/mdxnet_separator`;
const MODEL = 'UVR-MDX-NET-Inst_HQ_3.onnx';
const TIMEOUT_MS = 5 * 60 * 1000;

export type OnlineStage = 'uploading' | 'separating' | 'downloading';

export interface OnlineStems {
  instrumental: ArrayBuffer;
  vocals: ArrayBuffer;
}

interface FileData {
  url: string;
  orig_name?: string;
}

/** The server only accepts files with an audio extension. */
export function extension(type: string): string {
  const sub = type.split(';')[0].split('/')[1] ?? '';
  if (sub === 'mpeg' || sub === 'mp3') return 'mp3';
  if (sub === 'mp4' || sub === 'x-m4a' || sub === 'aac') return 'm4a';
  if (sub === 'x-wav' || sub === 'wave' || sub === 'vnd.wave') return 'wav';
  if (sub === 'x-flac') return 'flac';
  return /^(wav|flac|ogg|webm|opus)$/.test(sub) ? sub : 'mp3';
}

const UNAVAILABLE = 'The online vocal remover is unavailable right now. Try again later, or pick the AI or Quick method.';

/** Reads the result of a Gradio call from its event stream, or throws the server's error. */
export function parseResult(stream: string): FileData[] {
  const events = stream.split(/\n\n+/).map((block) => ({
    event: /^event: (.*)$/m.exec(block)?.[1],
    data: /^data: (.*)$/m.exec(block)?.[1],
  }));
  const done = events.find((e) => e.event === 'complete');
  if (done?.data) {
    const files = JSON.parse(done.data) as unknown;
    if (Array.isArray(files) && files.every((f) => typeof (f as FileData)?.url === 'string')) return files as FileData[];
  }
  const failed = events.find((e) => e.event === 'error');
  let message: unknown = null;
  try { message = failed?.data ? JSON.parse(failed.data) : null; } catch { message = failed?.data; }
  if (typeof message === 'string' && /quota/i.test(message)) {
    throw new Error('The free online vocal remover has reached its usage limit for now. Try again later, or pick the AI or Quick method.');
  }
  throw new Error(typeof message === 'string' && message ? `The online vocal remover failed: ${message}` : UNAVAILABLE);
}

/** Lossless output keeps the stems the same length as each other, so they line up when mixed. */
export async function separateOnline(song: Blob, onStage: (stage: OnlineStage) => void, signal: AbortSignal): Promise<OnlineStems> {
  // AbortSignal.any isn't in older iOS versions.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    return await run(song, onStage, signal, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function run(song: Blob, onStage: (stage: OnlineStage) => void, signal: AbortSignal, timeout: AbortSignal): Promise<OnlineStems> {
  const request = async (url: string, init?: RequestInit) => {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: timeout });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new Error(UNAVAILABLE);
    }
    if (!res.ok) throw new Error(UNAVAILABLE);
    return res;
  };

  onStage('uploading');
  const form = new FormData();
  form.append('files', song, `song.${extension(song.type)}`);
  const [path] = (await (await request(`${SPACE}/gradio_api/upload`, { method: 'POST', body: form })).json()) as string[];

  onStage('separating');
  const input = { path, meta: { _type: 'gradio.FileData' } };
  const call = await request(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [input, MODEL, 'flac', 1024, 256, true, 0.25, 1, 0.9, 0.7, ''] }),
  });
  const { event_id } = (await call.json()) as { event_id: string };
  const files = parseResult(await (await request(`${ENDPOINT}/${event_id}`)).text());
  const instrumental = files.find((f) => /instrumental/i.test(f.orig_name ?? f.url));
  const vocals = files.find((f) => /vocals/i.test(f.orig_name ?? f.url));
  if (!instrumental || !vocals) throw new Error(UNAVAILABLE);

  onStage('downloading');
  const [a, b] = await Promise.all([request(instrumental.url), request(vocals.url)]);
  return { instrumental: await a.arrayBuffer(), vocals: await b.arrayBuffer() };
}
