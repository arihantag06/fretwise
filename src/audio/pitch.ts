export interface PitchResult {
  freq: number;
  /** 0..1, how periodic the signal is. */
  clarity: number;
}

/**
 * YIN pitch detection (de Cheveigné & Kawahara, 2002) over the guitar range.
 * Returns null for silence or unpitched input.
 */
export function detectPitch(buf: Float32Array, sampleRate: number, minFreq = 60, maxFreq = 1200): PitchResult | null {
  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  if (Math.sqrt(rms / buf.length) < 0.008) return null;

  const maxTau = Math.min(Math.floor(sampleRate / minFreq), Math.floor(buf.length / 2));
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const window = buf.length - maxTau;
  const diff = new Float32Array(maxTau + 1);

  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < window; j++) {
      const d = buf[j] - buf[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += diff[tau];
    cmnd[tau] = running === 0 ? 1 : (diff[tau] * tau) / running;
  }

  const threshold = 0.15;
  let tau = -1;
  for (let t = minTau; t < maxTau; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 < maxTau && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;

  const prev = cmnd[tau - 1];
  const next = cmnd[tau + 1] ?? cmnd[tau];
  const denom = prev + next - 2 * cmnd[tau];
  const refined = denom !== 0 ? tau + (prev - next) / (2 * denom) : tau;

  return { freq: sampleRate / refined, clarity: 1 - cmnd[tau] };
}

/** Signed distance in cents from freq to the reference frequency. */
export const centsOff = (freq: number, reference: number) => 1200 * Math.log2(freq / reference);
