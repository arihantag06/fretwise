import { useEffect, useRef, useState } from 'react';
import { getAudioContext } from '../../audio/context';
import {
  ANALYSIS_RATE, type SongAnalysis, type Vocabulary, type WorkerRequest, type WorkerResponse,
} from '../../audio/songAnalysis';
import { useAnimationFrame } from '../../audio/useMicrophone';
import { saveSong } from '../../store/songs';
import { usePracticeTimer } from '../../store/practice';
import { MiniPlayer } from './MiniPlayer';
import { ResultView } from './ResultView';
import { ResultSlot } from './resultSlot';

const MAX_MINUTES = 15;

type Status = 'idle' | 'decoding' | 'analyzing' | 'done' | 'error';

async function decodeForAnalysis(file: File): Promise<Float32Array> {
  const decoded = await getAudioContext().decodeAudioData(await file.arrayBuffer());
  if (decoded.duration > MAX_MINUTES * 60) throw new Error(`Please use a file shorter than ${MAX_MINUTES} minutes.`);
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * ANALYSIS_RATE), ANALYSIS_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  return (await offline.startRendering()).getChannelData(0);
}

export function FileAnalyzer({ vocabulary, transpose }: { vocabulary: Vocabulary; transpose: number }) {
  const [file, setFile] = useState<{ name: string; url: string } | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<SongAnalysis | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);

  const audioRef = useRef<HTMLAudioElement>(null);
  const samplesRef = useRef<Float32Array | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const nameRef = useRef('');

  usePracticeTimer('songchords', playing, () => ({ detail: nameRef.current }));

  const analyze = (samples: Float32Array, vocab: Vocabulary) => {
    workerRef.current?.terminate();
    const worker = new Worker(new URL('../../audio/songAnalysis.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    setStatus('analyzing');
    setProgress(0);
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      if (e.data.type === 'progress') return setProgress(e.data.value);
      setAnalysis(e.data.result);
      setStatus('done');
      saveSong({ name: nameRef.current, source: 'file', vocabulary: vocab, analysis: e.data.result });
      worker.terminate();
    };
    worker.onerror = () => {
      setError('Analysis failed. Try a different file.');
      setStatus('error');
      worker.terminate();
    };
    const copy = samples.slice();
    const request: WorkerRequest = { samples: copy, sampleRate: ANALYSIS_RATE, vocabulary: vocab };
    worker.postMessage(request, [copy.buffer]);
  };

  const load = async (f: File) => {
    if (file) URL.revokeObjectURL(file.url);
    setFile({ name: f.name, url: URL.createObjectURL(f) });
    nameRef.current = f.name.replace(/\.[^.]+$/, '');
    setAnalysis(null);
    setError(null);
    setTime(0);
    setDuration(0);
    setStatus('decoding');
    try {
      samplesRef.current = await decodeForAnalysis(f);
      analyze(samplesRef.current, vocabulary);
    } catch (e) {
      setError(e instanceof Error && e.message.startsWith('Please') ? e.message : 'This file could not be decoded. Try MP3, WAV, M4A or OGG.');
      setStatus('error');
    }
  };

  useEffect(() => {
    if (samplesRef.current) analyze(samplesRef.current, vocabulary);
  }, [vocabulary]);

  useEffect(() => () => {
    workerRef.current?.terminate();
    if (file) URL.revokeObjectURL(file.url);
  }, [file]);

  useAnimationFrame(() => setTime(audioRef.current?.currentTime ?? 0), playing);

  const seek = (t: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = t;
    setTime(t);
    if (audio.paused) void audio.play();
  };
  const scrub = (t: number) => {
    if (audioRef.current) audioRef.current.currentTime = t;
    setTime(t);
  };
  const toggle = () => {
    const audio = audioRef.current;
    if (audio) void (audio.paused ? audio.play() : audio.pause());
  };

  return (
    <>
      <label className="card dropzone">
        <input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); }} />
        <span className="drop-title">{file ? file.name : 'Upload a song'}</span>
        <span className="muted small">MP3, WAV, M4A, OGG or FLAC up to {MAX_MINUTES} minutes. Analysis runs on your device; nothing is uploaded.</span>
      </label>

      {(status === 'decoding' || status === 'analyzing') && (
        <div className="card">
          <div className="row-between small">
            <span>{status === 'decoding' ? 'Reading audio…' : 'Finding chords…'}</span>
            <span className="muted">{status === 'analyzing' ? `${Math.round(progress * 100)}%` : ''}</span>
          </div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${status === 'decoding' ? 5 : progress * 100}%` }} /></div>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      {file && (
        <audio
          ref={audioRef}
          src={file.url}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onSeeked={(e) => setTime(e.currentTarget.currentTime)}
        />
      )}

      {analysis && status === 'done' && (
        <ResultSlot>
          <ResultView title={nameRef.current} analysis={analysis} transpose={transpose} currentTime={time} onSeek={seek} />
        </ResultSlot>
      )}

      {file && (
        <MiniPlayer
          title={nameRef.current}
          fallbackSubtitle="Your file"
          playing={playing}
          time={time}
          duration={duration}
          onToggle={toggle}
          onScrub={scrub}
        />
      )}
    </>
  );
}
