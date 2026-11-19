import { useCallback, useEffect, useRef, useState } from 'react';
import { getAudioContext } from './context';

export interface MicHandle {
  analyser: AnalyserNode;
  sampleRate: number;
}

export function useMicrophone(fftSize = 4096) {
  const [mic, setMic] = useState<MicHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const stop = useCallback(() => {
    sourceRef.current?.disconnect();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    sourceRef.current = null;
    streamRef.current = null;
    setMic(null);
  }, []);

  const start = useCallback(async () => {
    setError(null);
    try {
      const ctx = getAudioContext();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = fftSize;
      analyser.smoothingTimeConstant = 0;
      source.connect(analyser);
      streamRef.current = stream;
      sourceRef.current = source;
      setMic({ analyser, sampleRate: ctx.sampleRate });
    } catch (e) {
      setError(e instanceof DOMException && e.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow it in your browser settings and try again.'
        : 'Could not open the microphone.');
    }
  }, [fftSize]);

  useEffect(() => stop, [stop]);

  return { mic, error, start, stop };
}

/** Calls fn on every animation frame while active. */
export function useAnimationFrame(fn: () => void, active: boolean) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!active) return;
    let id = requestAnimationFrame(function loop() {
      fnRef.current();
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [active]);
}
