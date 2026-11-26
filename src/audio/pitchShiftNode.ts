import workletUrl from './pitchShift.worklet.ts?worker&url';
import { PITCH_SHIFT_PROCESSOR, shifterLatency } from './pitchShift';

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

/** A stereo node that transposes whatever passes through it by its `semitones` parameter. */
export async function createPitchShiftNode(ctx: BaseAudioContext, semitones = 0) {
  let ready = loaded.get(ctx);
  if (!ready) {
    ready = ctx.audioWorklet.addModule(workletUrl);
    loaded.set(ctx, ready);
  }
  await ready;
  const node = new AudioWorkletNode(ctx, PITCH_SHIFT_PROCESSOR, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
  });
  node.parameters.get('semitones')!.value = semitones;
  return node;
}

/** The karaoke mix rendered offline: instrumental + vocals · (original − instrumental), transposed. */
export async function renderMix(original: AudioBuffer, instrumental: AudioBuffer, vocals: number, semitones: number) {
  const { sampleRate, length } = original;
  const latency = semitones ? shifterLatency(sampleRate) : 0;
  const ctx = new OfflineAudioContext(2, length + latency, sampleRate);
  const out = semitones ? await createPitchShiftNode(ctx, semitones) : ctx.destination;
  if (out !== ctx.destination) out.connect(ctx.destination);
  for (const [buffer, gain] of [[original, vocals], [instrumental, 1 - vocals]] as const) {
    const source = ctx.createBufferSource();
    const g = ctx.createGain();
    source.buffer = buffer;
    g.gain.value = gain;
    source.connect(g).connect(out);
    source.start();
  }
  const rendered = await ctx.startRendering();
  return [0, 1].map((c) => rendered.getChannelData(c).slice(latency));
}
