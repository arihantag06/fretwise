import * as ort from 'onnxruntime-web/webgpu';
import { MDX, separateInstrumental } from './mdx';
import { setTimeFrames } from './onnxShape';
import { type VocalRemovalRequest, type VocalRemovalResponse, isEffectivelyMono, removeCenter } from './vocalRemover';

const MODEL_CACHE = 'fretwise-models';

const post = (message: VocalRemovalResponse, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

/** The model is downloaded once and then served from Cache Storage. */
async function loadModel(): Promise<Uint8Array> {
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  const hit = await cache?.match(MDX.url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(MDX.url);
  if (!res.ok || !res.body) throw new Error('The AI model could not be downloaded. Check your internet connection.');
  const total = Number(res.headers.get('Content-Length')) || MDX.bytes;
  const bytes = new Uint8Array(total);
  const reader = res.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value, loaded);
    loaded += value.length;
    post({ type: 'progress', stage: 'model', value: loaded / total });
  }
  try {
    await cache?.put(MDX.url, new Response(bytes));
  } catch {
    // Storage full or unavailable: the model is downloaded again next time.
  }
  return bytes;
}

/** A device always asks for the same chunk size, so the session is built for it once. */
let session: Promise<{ session: ort.InferenceSession; gpu: boolean; dimT: number }> | null = null;

async function createSession(chunkFrames: number) {
  const model = await loadModel();
  const dimT = chunkFrames !== MDX.dimT && setTimeFrames(model, chunkFrames) === 2 ? chunkFrames : MDX.dimT;
  if ('gpu' in navigator) {
    try {
      return { session: await ort.InferenceSession.create(model, { executionProviders: ['webgpu'] }), gpu: true, dimT };
    } catch {
      // No usable GPU adapter; fall through to the CPU.
    }
  }
  return { session: await ort.InferenceSession.create(model, { executionProviders: ['wasm'] }), gpu: false, dimT };
}

async function separateWithModel(left: Float32Array, right: Float32Array, chunkFrames: number) {
  session ??= createSession(chunkFrames).catch((e: unknown) => {
    session = null;
    throw e;
  });
  const { session: s, gpu, dimT } = await session;
  post({ type: 'progress', stage: 'separating', value: 0, gpu });
  return separateInstrumental(left, right, async (spec) => {
    const input = new ort.Tensor('float32', spec, [1, 4, MDX.dimF, dimT]);
    const result = await s.run({ [s.inputNames[0]]: input });
    input.dispose();
    const output = result[s.outputNames[0]];
    const data = (await output.getData()) as Float32Array;
    output.dispose();
    return data;
  }, { ...MDX, dimT }, (value) => post({ type: 'progress', stage: 'separating', value, gpu }));
}

self.onmessage = async (e: MessageEvent<VocalRemovalRequest>) => {
  const { method, left, right, sampleRate, chunkFrames } = e.data;
  try {
    let out: { left: Float32Array; right: Float32Array };
    if (method === 'ai') {
      out = await separateWithModel(left, right, chunkFrames);
    } else {
      if (isEffectivelyMono(left, right)) return post({ type: 'mono' });
      out = removeCenter(left, right, sampleRate, (value) => post({ type: 'progress', stage: 'separating', value }));
    }
    post({ type: 'done', left: out.left, right: out.right }, [out.left.buffer, out.right.buffer]);
  } catch (err) {
    const onGpu = method === 'ai' && (await session?.catch(() => null))?.gpu === true;
    // A lost GPU device can't be reused; the page retries in a fresh worker.
    if (method === 'ai') session = null;
    post({ type: 'error', message: err instanceof Error ? err.message : 'Removing the vocals failed.', gpu: onGpu });
  }
};
