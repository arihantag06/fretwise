let ctx: AudioContext | null = null;

/** Shared AudioContext. Must first be called from a user gesture so the browser allows audio. */
export function getAudioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext({ latencyHint: 'interactive' });
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
