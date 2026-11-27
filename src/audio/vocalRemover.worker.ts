import * as ort from 'onnxruntime-web/webgpu';
import { MDX, separateInstrumental } from './mdx';
import { type VocalRemovalRequest, type VocalRemovalResponse, isEffectivelyMono, removeCenter } from './vocalRemover';

const MODEL_CACHE = 'fretwise-models';

const post = (message: VocalRemovalResponse, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

/** The model is downloaded once and then served from Cache Storage. */
async function loadModel(url: string, bytes: number): Promise<Uint8Array> {
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error('The AI model could not be downloaded. Check your internet connection.');
  const total = Number(res.headers.get('Content-Length')) || bytes;
  const model = new Uint8Array(total);
  const reader = res.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    model.set(value, loaded);
    loaded += value.length;
    post({ type: 'progress', stage: 'model', value: loaded / total });
  }
  try {
    await cache?.put(url, new Response(model));
  } catch {
    // Storage full or unavailable: the model is downloaded again next time.
  }
  return model;
}

let session: Promise<{ session: ort.InferenceSession; gpu: boolean }> | null = null;

async function createSession() {
  const adapter = 'gpu' in navigator ? await navigator.gpu.requestAdapter().catch(() => null) : null;
  if (adapter) {
    const fp16 = adapter.features.has('shader-f16');
    try {
      const model = await (fp16 ? loadModel(MDX.fp16Url, MDX.fp16Bytes) : loadModel(MDX.url, MDX.bytes));
      return { session: await ort.InferenceSession.create(model, { executionProviders: ['webgpu'] }), gpu: true };
    } catch {
      // The GPU can't run it; fall through to the CPU.
    }
  }
  const model = await loadModel(MDX.url, MDX.bytes);
  return { session: await ort.InferenceSession.create(model, { executionProviders: ['wasm'] }), gpu: false };
}

const getSession = () => (session ??= createSession().catch((e: unknown) => {
  session = null;
  throw e;
}));

async function separateWithModel(left: Float32Array, right: Float32Array) {
  const { session: s, gpu } = await getSession();
  post({ type: 'progress', stage: 'separating', value: 0, gpu });
  return separateInstrumental(left, right, async (spec) => {
    const input = new ort.Tensor('float32', spec, [1, 4, MDX.dimF, MDX.dimT]);
    const result = await s.run({ [s.inputNames[0]]: input });
    input.dispose();
    const output = result[s.outputNames[0]];
    const data = (await output.getData()) as Float32Array;
    output.dispose();
    return data;
  }, MDX, (value) => post({ type: 'progress', stage: 'separating', value, gpu }));
}

self.onmessage = async (e: MessageEvent<VocalRemovalRequest>) => {
  const request = e.data;
  if (request.method === 'warm') {
    getSession().catch(() => {
      // Reported when a song is actually separated.
    });
    return;
  }
  const { method, left, right, sampleRate } = request;
  try {
    let out: { left: Float32Array; right: Float32Array };
    if (method === 'ai') {
      out = await separateWithModel(left, right);
    } else {
      if (isEffectivelyMono(left, right)) return post({ type: 'mono' });
      out = removeCenter(left, right, sampleRate, (value) => post({ type: 'progress', stage: 'separating', value }));
    }
    post({ type: 'done', left: out.left, right: out.right }, [out.left.buffer, out.right.buffer]);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : 'Removing the vocals failed.' });
  }
};
