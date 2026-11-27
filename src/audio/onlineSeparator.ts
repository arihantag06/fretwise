/**
 * Vocal removal on a free, public Hugging Face Space (a GPU server running the same MDX-Net model
 * the app runs locally), for phones that run out of memory doing it on the device.
 * https://huggingface.co/spaces/TheStinger/UVR5_UI
 *
 * Free GPU time is limited per network (about 2 minutes a day without a Hugging Face account), so
 * callers need a fallback.
 */
const SPACE = 'https://thestinger-uvr5-ui.hf.space';
const API_NAME = 'mdxnet_separator';
const MODEL = 'UVR-MDX-NET-Inst_HQ_3.onnx';
const TIMEOUT_MS = 5 * 60 * 1000;

export type OnlineProgress =
  | { stage: 'uploading' }
  | { stage: 'queued'; position: number }
  | { stage: 'separating' }
  | { stage: 'downloading'; value: number };

export interface OnlineStems {
  instrumental: ArrayBuffer;
  vocals: ArrayBuffer;
}

interface FileData {
  url: string;
  orig_name?: string;
}

/** A message on Gradio's queue stream. */
export interface QueueMessage {
  msg: string;
  rank?: number;
  success?: boolean;
  output?: { data?: unknown[]; error?: string | null; title?: string };
}

/** The free GPU time for this network is used up for the day. */
export class QuotaError extends Error {}

const UNAVAILABLE = 'The online vocal remover is unavailable right now.';

/** The server only accepts files with an audio extension. */
export function extension(type: string): string {
  const sub = type.split(';')[0].split('/')[1] ?? '';
  if (sub === 'mpeg' || sub === 'mp3') return 'mp3';
  if (sub === 'mp4' || sub === 'x-m4a' || sub === 'aac') return 'm4a';
  if (sub === 'x-wav' || sub === 'wave' || sub === 'vnd.wave') return 'wav';
  if (sub === 'x-flac') return 'flac';
  return /^(wav|flac|ogg|webm|opus)$/.test(sub) ? sub : 'mp3';
}

/** Reports progress for a queue message, and returns the output files once the job is done. */
export function interpret(message: QueueMessage, onProgress: (p: OnlineProgress) => void): FileData[] | null {
  if (message.msg === 'estimation') {
    if (message.rank) onProgress({ stage: 'queued', position: message.rank });
    return null;
  }
  if (message.msg === 'process_starts') {
    onProgress({ stage: 'separating' });
    return null;
  }
  if (message.msg !== 'process_completed') return null;
  const output = message.output ?? {};
  if (message.success && Array.isArray(output.data)) {
    const files = output.data.filter((f): f is FileData => typeof (f as FileData | null)?.url === 'string');
    if (files.length) return files;
  }
  const error = `${output.title ?? ''} ${output.error ?? ''}`;
  if (/quota|limit/i.test(error)) throw new QuotaError('Today\'s free online AI time for your network is used up (Hugging Face allows a few songs a day).');
  throw new Error(output.error ? `The online vocal remover failed (${output.error.replace(/\.$/, '')}).` : UNAVAILABLE);
}

/** Yields the JSON messages of a server-sent event stream. */
async function* events(res: Response): AsyncGenerator<QueueMessage> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
    let end;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const data = /^data: ?(.*)$/m.exec(buffer.slice(0, end))?.[1];
      buffer = buffer.slice(end + 2);
      if (data) yield JSON.parse(data) as QueueMessage;
    }
  }
}

let fnIndex: Promise<number> | null = null;

/** Lossless output keeps the stems the same length as each other, so they line up when mixed. */
export async function separateOnline(song: Blob, onProgress: (p: OnlineProgress) => void, signal: AbortSignal): Promise<OnlineStems> {
  // AbortSignal.any isn't in older iOS versions.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await run(song, onProgress, signal, controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

async function run(song: Blob, onProgress: (p: OnlineProgress) => void, signal: AbortSignal, timeout: AbortSignal): Promise<OnlineStems> {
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

  onProgress({ stage: 'uploading' });
  fnIndex ??= request(`${SPACE}/config`)
    .then((res) => res.json() as Promise<{ dependencies: { id: number; api_name?: string }[] }>)
    .then(({ dependencies }) => {
      const fn = dependencies.find((d) => d.api_name === API_NAME);
      if (!fn) throw new Error(UNAVAILABLE);
      return fn.id;
    })
    .catch((e: unknown) => { fnIndex = null; throw e; });
  const form = new FormData();
  form.append('files', song, `song.${extension(song.type)}`);
  const [fn, [path]] = await Promise.all([
    fnIndex,
    request(`${SPACE}/gradio_api/upload`, { method: 'POST', body: form }).then((res) => res.json() as Promise<string[]>),
  ]);

  // The queue reports the place in line and the real error (e.g. quota), unlike the simpler call API.
  const session = Math.random().toString(36).slice(2, 13);
  const input = { path, meta: { _type: 'gradio.FileData' } };
  await request(`${SPACE}/gradio_api/queue/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      data: [input, MODEL, 'flac', 1024, 256, true, 0.25, 1, 0.9, 0.7, ''],
      fn_index: fn,
      session_hash: session,
      event_data: null,
      trigger_id: null,
    }),
  });
  let files: FileData[] | null = null;
  for await (const message of events(await request(`${SPACE}/gradio_api/queue/data?session_hash=${session}`))) {
    files = interpret(message, onProgress);
    if (files) break;
  }
  const instrumental = files?.find((f) => /instrumental/i.test(f.orig_name ?? f.url));
  const vocals = files?.find((f) => /vocals/i.test(f.orig_name ?? f.url));
  if (!instrumental || !vocals) throw new Error(UNAVAILABLE);

  onProgress({ stage: 'downloading', value: 0 });
  const responses = await Promise.all([request(instrumental.url), request(vocals.url)]);
  const total = responses.reduce((sum, res) => sum + Number(res.headers.get('Content-Length') ?? 0), 0);
  let loaded = 0;
  const [a, b] = await Promise.all(responses.map(async (res) => {
    if (!res.body || !total) return res.arrayBuffer();
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      onProgress({ stage: 'downloading', value: Math.min(1, loaded / total) });
    }
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of chunks) { out.set(c, offset); offset += c.length; }
    return out.buffer;
  }));
  return { instrumental: a, vocals: b };
}
