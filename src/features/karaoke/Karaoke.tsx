import { type FormEvent, useEffect, useRef, useState } from 'react';
import { getAudioContext } from '../../audio/context';
import { useAnimationFrame } from '../../audio/useMicrophone';
import { MDX } from '../../audio/mdx';
import { type OnlineProgress, separateOnline } from '../../audio/onlineSeparator';
import { renderMix } from '../../audio/pitchShiftNode';
import { type RemovalMethod, type VocalRemovalRequest, type VocalRemovalResponse } from '../../audio/vocalRemover';
import { encodeWav } from '../../audio/wav';
import { usePracticeTimer } from '../../store/practice';
import { LyricsPanel } from '../songs/LyricsPanel';
import { MiniPlayer } from '../songs/MiniPlayer';
import { youtubeId } from '../songs/youtube';
import { fetchYouTubeAudio, wakeDownloadServer } from './downloadServer';
import { TabCapture } from './TabCapture';
import { useKaraokePlayer } from './useKaraokePlayer';

const MAX_MINUTES = 10;
/** Beyond about half an octave, voices and instruments start to sound processed. */
const MAX_SEMITONES = 6;
const VOCAL_PRESETS = [
  { value: 0, label: 'Off' },
  { value: 0.15, label: 'Guide' },
  { value: 0.5, label: 'Half' },
  { value: 1, label: 'Original' },
];

type Status = 'idle' | 'downloading' | 'decoding' | 'separating' | 'ready' | 'error';
type Method = RemovalMethod | 'online';

function describeOnline(p: OnlineProgress): string {
  if (p.stage === 'uploading') return 'Uploading the song…';
  if (p.stage === 'queued') return `Waiting in line on the server (${p.position} ahead)…`;
  if (p.stage === 'separating') return 'Removing vocals on the server (usually under a minute)…';
  return 'Downloading the karaoke track…';
}

interface Song {
  name: string;
  /** Lyrics are shared with the Songs page: by file name, or `yt:<id>` for videos. */
  lyricsKey: string;
  artwork?: string;
}

const MONO_ERROR = 'This recording is mono, so the Quick method can\'t tell the voice from the instruments. Use the Online method instead.';

/**
 * Decodes to stereo at the model's sample rate, so the original and the instrumental line up sample
 * for sample. A context at that rate resamples while decoding, which avoids holding a second
 * full-length copy of the song: phones (iPhone Safari especially) kill the page when memory runs out.
 */
async function decodeForModel(data: ArrayBuffer): Promise<AudioBuffer> {
  const decoded = await new OfflineAudioContext(2, 1, MDX.sampleRate).decodeAudioData(data);
  if (decoded.numberOfChannels === 2) return decoded;
  const stereo = new AudioBuffer({ numberOfChannels: 2, length: decoded.length, sampleRate: decoded.sampleRate });
  stereo.copyToChannel(decoded.getChannelData(0), 0);
  stereo.copyToChannel(decoded.getChannelData(decoded.numberOfChannels > 1 ? 1 : 0), 1);
  return stereo;
}

/**
 * Set while a song is processed. If it's still set when the page loads, the browser killed the page
 * part-way (out of memory on phones) and reloaded it.
 */
const PROCESSING_KEY = 'fretwise.karaoke.processing';
const CRASH_WINDOW_MS = 10 * 60 * 1000;

function takeCrashNotice(): string | null {
  const raw = localStorage.getItem(PROCESSING_KEY);
  localStorage.removeItem(PROCESSING_KEY);
  const at = Number(raw);
  if (!at || Date.now() - at > CRASH_WINDOW_MS) return null;
  return 'The page reloaded while making the last karaoke track, which usually means this device ran out of memory. Use the Online method, which does the work on a server.';
}

let crashNotice = takeCrashNotice();

// Saved tracks and the half-precision model from an earlier, less clean version of the AI.
if (typeof caches !== 'undefined') {
  void caches.delete('fretwise-karaoke').catch(() => false);
  void caches.open('fretwise-models').then((cache) => cache.delete('/models/UVR-MDX-NET-Inst_HQ_3.fp16.onnx')).catch(() => false);
}

/** Phones, tablets (iPadOS reports itself as a Mac with a touch screen) and devices with little memory. */
const LOW_MEMORY = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent))
  || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
/** Running the AI locally makes phones run out of memory and reload the page. */
const ON_DEVICE = !LOW_MEMORY;
/** A quarter of the usual model run, for GPUs that fail on full-size runs. */
const SMALL_CHUNK_FRAMES = 64;
export function Karaoke() {
  const [mode, setMode] = useState<'file' | 'youtube'>('file');
  const [link, setLink] = useState('');
  const [song, setSong] = useState<Song | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<{ stage: 'model' | 'separating'; value: number; gpu?: boolean }>({ stage: 'separating', value: 0 });
  const [error, setError] = useState<string | null>(() => crashNotice);
  const [tracks, setTracks] = useState<{ original: AudioBuffer; instrumental: AudioBuffer } | null>(null);
  const [vocals, setVocals] = useState(0);
  const [semitones, setSemitones] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [time, setTime] = useState(0);
  const [method, setMethod] = useState<Method>(ON_DEVICE ? 'ai' : 'online');
  const [online, setOnline] = useState<OnlineProgress>({ stage: 'uploading' });
  /** Why the song was made with another method than the one picked. */
  const [notice, setNotice] = useState<string | null>(null);
  const [capture, setCapture] = useState<{ id: string; artwork: string; reason?: string } | null>(null);
  /** Kept alive between songs so the AI model is only loaded once. */
  const workerRef = useRef<Worker | null>(null);
  const busy = useRef(false);
  const onlineRef = useRef<AbortController | null>(null);
  /** The song as loaded, kept so it can be processed again with another method. */
  const sourceRef = useRef<Blob | null>(null);
  const originalRef = useRef<AudioBuffer | null>(null);
  const loadId = useRef(0);
  const name = song?.name ?? '';

  const player = useKaraokePlayer(tracks, vocals, semitones);
  usePracticeTimer('karaoke', player.playing, () => ({ detail: name }));
  useAnimationFrame(() => setTime(player.position()), player.playing);

  useEffect(() => {
    crashNotice = null;
    return () => {
      workerRef.current?.terminate();
      onlineRef.current?.abort();
      localStorage.removeItem(PROCESSING_KEY);
    };
  }, []);

  const fail = (message: string) => {
    setError(message);
    setStatus('error');
  };

  /** Starts a new load and returns a check that is false once a newer one has begun. */
  const begin = (next: Song | null, status: Status) => {
    if (busy.current) {
      workerRef.current?.terminate();
      workerRef.current = null;
      busy.current = false;
      localStorage.removeItem(PROCESSING_KEY);
    }
    onlineRef.current?.abort();
    onlineRef.current = null;
    const id = ++loadId.current;
    setCapture(null);
    setSong(next);
    setTracks(null);
    setError(null);
    setNotice(null);
    setTime(0);
    setStatus(status);
    return () => loadId.current === id;
  };

  const loadFile = (file: File) => {
    const name = file.name.replace(/\.[^.]+$/, '');
    const current = begin({ name, lyricsKey: name }, 'decoding');
    setSemitones(0);
    start(file, current);
  };

  const loadYouTube = async (e: FormEvent) => {
    e.preventDefault();
    const id = youtubeId(link);
    if (!id) return fail('Paste a full YouTube video link, e.g. https://www.youtube.com/watch?v=…');
    getAudioContext();
    const artwork = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    const current = begin({ name: 'YouTube video', lyricsKey: `yt:${id}`, artwork }, 'downloading');
    setSemitones(0);
    // If the download server is down or blocked, the song is recorded from the tab instead.
    const res = await fetchYouTubeAudio(id);
    if (!current()) return;
    if (!res?.ok) {
      if (res?.status === 413) return fail(await res.text());
      const serverError = res ? await res.text() : null;
      setStatus('idle');
      setCapture({ id, artwork, reason: serverError ? `The download didn't work (${serverError.replace(/\.$/, '')}).` : undefined });
      return;
    }
    const title = decodeURIComponent(res.headers.get('X-Title') ?? '') || 'YouTube video';
    setSong({ name: title, lyricsKey: `yt:${id}`, artwork });
    const data = await res.blob();
    if (current()) start(data, current);
  };

  const onRecorded = (id: string, artwork: string) => (data: Blob, title: string) => {
    start(data, begin({ name: title || 'YouTube video', lyricsKey: `yt:${id}`, artwork }, 'decoding'));
  };

  const start = (source: Blob, current: () => boolean) => {
    sourceRef.current = source;
    originalRef.current = null;
    separate(source, method, current);
  };

  const separate = (source: Blob, using: Method, current: () => boolean) => {
    if (using === 'online') void separateRemotely(source, current);
    else if (originalRef.current) removeVocals(originalRef.current, using, current);
    else void decodeAndRemove(source, using, current);
  };

  const decodeAndRemove = async (source: Blob, using: RemovalMethod, current: () => boolean) => {
    setStatus('decoding');
    let decoded: AudioBuffer;
    try {
      decoded = await decodeForModel(await source.arrayBuffer());
    } catch {
      return current() && fail('This audio could not be decoded. Try MP3, WAV, M4A or OGG.');
    }
    if (!current()) return;
    if (decoded.duration > MAX_MINUTES * 60) return fail(`Please use a song shorter than ${MAX_MINUTES} minutes.`);
    originalRef.current = decoded;
    removeVocals(decoded, using, current);
  };

  /** The device only decodes the two finished stems, so it never holds more than two copies of the song. */
  const separateRemotely = async (source: Blob, current: () => boolean) => {
    const controller = new AbortController();
    onlineRef.current = controller;
    setStatus('separating');
    setOnline({ stage: 'uploading' });
    try {
      const stems = await separateOnline(source, (p) => current() && setOnline(p), controller.signal);
      if (!current()) return;
      setStatus('decoding');
      let instrumental: AudioBuffer;
      let original: AudioBuffer;
      try {
        instrumental = await decodeForModel(stems.instrumental);
        original = await decodeForModel(stems.vocals);
      } catch {
        throw new Error('The online result could not be read on this device.');
      }
      if (!current()) return;
      // Rebuilt from the stems rather than decoded from the upload, so it lines up with the instrumental.
      for (let ch = 0; ch < 2; ch++) {
        const mix = original.getChannelData(ch);
        const inst = instrumental.getChannelData(ch);
        for (let i = 0, n = Math.min(mix.length, inst.length); i < n; i++) mix[i] += inst[i];
      }
      onlineRef.current = null;
      originalRef.current = original;
      setTracks({ original, instrumental });
      setStatus('ready');
    } catch (e) {
      if (!current()) return;
      onlineRef.current = null;
      // Something is better than nothing: Quick works on any device, with no server.
      const reason = e instanceof Error ? e.message : 'The online vocal remover failed.';
      setNotice(`${reason} Made a Quick karaoke track instead, which removes less of the voice. Pick Online to try again later.`);
      setMethod('stereo');
      separate(source, 'stereo', current);
    }
  };

  /**
   * On some laptops (often Windows with integrated graphics) the GPU driver resets mid-song, because
   * one model run takes too long or needs too much memory. Shorter runs usually get through; if not,
   * the song is made online instead.
   */
  const recoverFromGpu = (original: AudioBuffer, chunkFrames: number, current: () => boolean) => {
    workerRef.current?.terminate();
    workerRef.current = null;
    if (chunkFrames > SMALL_CHUNK_FRAMES) {
      setNotice('Your graphics card stopped part-way, so the AI went over the song again in smaller steps.');
      return removeVocals(original, 'ai', current, SMALL_CHUNK_FRAMES);
    }
    const source = sourceRef.current;
    if (!source) return fail('Your graphics card couldn\'t finish removing the vocals. Try the Online or Quick method.');
    setNotice('Your graphics card couldn\'t finish removing the vocals, so the song is being made online instead.');
    setMethod('online');
    separate(source, 'online', current);
  };

  const removeVocals = (original: AudioBuffer, using: RemovalMethod, current: () => boolean, chunkFrames = MDX.dimT) => {
    const worker = (workerRef.current ??= new Worker(new URL('../../audio/vocalRemover.worker.ts', import.meta.url), { type: 'module' }));
    busy.current = true;
    setStatus('separating');
    setProgress({ stage: 'separating', value: 0 });
    worker.onmessage = (e: MessageEvent<VocalRemovalResponse>) => {
      if (!current()) return;
      const msg = e.data;
      if (msg.type === 'progress') return setProgress({ stage: msg.stage, value: msg.value, gpu: msg.gpu });
      busy.current = false;
      localStorage.removeItem(PROCESSING_KEY);
      if (msg.type === 'mono') return fail(MONO_ERROR);
      if (msg.type === 'error') {
        if (using === 'ai' && msg.gpu) return recoverFromGpu(original, chunkFrames, current);
        return fail(using === 'ai' ? 'Removing the vocals failed. Try the Online or Quick method.' : msg.message);
      }
      const instrumental = new AudioBuffer({ numberOfChannels: 2, length: original.length, sampleRate: original.sampleRate });
      instrumental.copyToChannel(msg.left as Float32Array<ArrayBuffer>, 0);
      instrumental.copyToChannel(msg.right as Float32Array<ArrayBuffer>, 1);
      setTracks({ original, instrumental });
      setStatus('ready');
    };
    worker.onerror = () => {
      busy.current = false;
      localStorage.removeItem(PROCESSING_KEY);
      worker.terminate();
      workerRef.current = null;
      fail('Removing the vocals failed. Try the Quick method instead.');
    };
    const left = original.getChannelData(0).slice();
    const right = original.getChannelData(1).slice();
    const request: VocalRemovalRequest = { method: using, left, right, sampleRate: original.sampleRate, chunkFrames };
    localStorage.setItem(PROCESSING_KEY, String(Date.now()));
    worker.postMessage(request, [left.buffer, right.buffer]);
  };

  const changeMethod = (next: Method) => {
    setMethod(next);
    const source = sourceRef.current;
    if (!source || !song || (next === method && status !== 'error')) return;
    separate(source, next, begin(song, 'separating'));
  };

  const download = async () => {
    if (!tracks) return;
    setExporting(true);
    let channels: Float32Array[];
    try {
      channels = await renderMix(tracks.original, tracks.instrumental, vocals, semitones);
    } catch {
      setExporting(false);
      return setError('The track could not be prepared for download.');
    }
    setExporting(false);
    const url = URL.createObjectURL(encodeWav(channels, tracks.original.sampleRate));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name} (karaoke${semitones ? `, ${semitones > 0 ? '+' : ''}${semitones}` : ''}).wav`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onlineBusy = status === 'separating' && method === 'online';
  const fraction = onlineBusy ? (online.stage === 'downloading' ? online.value : null) : progress.value;
  const indeterminate = status === 'downloading' || (onlineBusy && fraction === null);

  const seek = (t: number) => {
    player.seek(t);
    setTime(t);
  };
  const scrub = (t: number) => {
    player.seek(t, true);
    setTime(t);
  };

  return (
    <section className="page karaoke-page">
      <header className="page-head">
        <h2>Karaoke</h2>
        <p className="muted">Turn any song into a karaoke track. The lead vocal is removed by AI, and synced lyrics scroll along as you sing.</p>
      </header>

      <div className="karaoke-grid">
        <div className="karaoke-side">
          <div className="segmented">
            <button className={mode === 'file' ? 'active' : ''} onClick={() => setMode('file')}>Upload file</button>
            <button className={mode === 'youtube' ? 'active' : ''} onClick={() => { setMode('youtube'); wakeDownloadServer(); }}>YouTube link</button>
          </div>

          {mode === 'file' ? (
            <label className="card dropzone">
              <input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = ''; }} />
              <span className="drop-title">{song && !song.artwork ? song.name : 'Upload a song'}</span>
              <span className="muted small">MP3, WAV, M4A, OGG or FLAC up to {MAX_MINUTES} minutes.{method === 'online' ? '' : ' Nothing is uploaded.'}</span>
            </label>
          ) : (
            <form className="card link-form karaoke-link" onSubmit={loadYouTube}>
              <input
                type="url"
                placeholder="Paste a YouTube link"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              <button className="btn btn-primary" type="submit" disabled={status === 'downloading'}>Make karaoke</button>
              <span className="muted small">Songs up to {MAX_MINUTES} minutes.</span>
            </form>
          )}

          {mode === 'youtube' && capture && (
            <TabCapture
              key={capture.id}
              videoId={capture.id}
              maxSeconds={MAX_MINUTES * 60}
              reason={capture.reason}
              onRecorded={onRecorded(capture.id, capture.artwork)}
            />
          )}

          <div className="karaoke-method">
            <span className="muted small">Vocal removal</span>
            <div className="segmented">
              <button className={method === 'online' ? 'active' : ''} onClick={() => changeMethod('online')}>Online</button>
              {ON_DEVICE && <button className={method === 'ai' ? 'active' : ''} onClick={() => changeMethod('ai')}>On device</button>}
              <button className={method === 'stereo' ? 'active' : ''} onClick={() => changeMethod('stereo')}>Quick</button>
            </div>
            <span className="muted small">
              {method === 'online'
                ? 'The song is sent to a free public AI server (on Hugging Face), which removes the vocals in under a minute. Free use is limited to a few songs a day per network.'
                : method === 'ai'
                  ? `The same AI, running on your device: nothing is uploaded. The ${Math.round(MDX.bytes / 1e6)} MB model downloads once.`
                  : 'Instant and works offline, but only removes a singer who is in the middle of a wide stereo mix.'}
            </span>
          </div>
          {notice && <p className="karaoke-notice small">{notice}</p>}

          {(status === 'downloading' || status === 'decoding' || status === 'separating') && (
            <div className="card">
              <div className="row-between small">
                <span>
                  {status === 'separating'
                    ? onlineBusy ? describeOnline(online)
                      : progress.stage === 'model' ? 'Downloading the AI model (one time only)…' : 'Removing vocals…'
                    : status === 'downloading' ? 'Downloading from YouTube (can take up to a minute)…' : 'Reading audio…'}
                </span>
                <span className="muted">{status === 'separating' && fraction !== null ? `${Math.round(fraction * 100)}%` : ''}</span>
              </div>
              <div className="progress-track">
                <div
                  className={`progress-fill ${indeterminate ? 'indeterminate' : ''}`}
                  style={indeterminate ? undefined : { width: `${status === 'decoding' ? 5 : (fraction ?? 0) * 100}%` }}
                />
              </div>
              {onlineBusy && <span className="muted small">Keep this page open until it finishes.</span>}
              {status === 'separating' && !onlineBusy && progress.stage === 'separating' && progress.gpu === false && (
                <span className="muted small">Your browser can't use the graphics card for this, so it runs on the processor and takes a few minutes.</span>
              )}
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </div>

        {tracks ? (
          <div className="karaoke-main">
            <div className="karaoke-controls">
              <div className="card">
                <div className="row-between">
                  <h3>Vocals</h3>
                  <span className="muted small">{vocals === 0 ? 'Removed' : `${Math.round(vocals * 100)}%`}</span>
                </div>
                <input
                  type="range" min={0} max={1} step={0.05} value={vocals}
                  onChange={(e) => setVocals(Number(e.target.value))} aria-label="Vocal level"
                />
                <div className="pill-row">
                  {VOCAL_PRESETS.map((p) => (
                    <button key={p.value} className={`pill ${vocals === p.value ? 'active' : ''}`} onClick={() => setVocals(p.value)}>{p.label}</button>
                  ))}
                </div>
                {method === 'stereo' && (
                  <p className="muted small karaoke-tip">
                    Works best on studio recordings with the singer in the middle of the mix. Backing vocals and reverb that are spread wide may still come through.
                  </p>
                )}
              </div>

              <div className="card">
                <div className="row-between">
                  <h3>Key</h3>
                  <div className="transpose">
                    <button className="btn btn-ghost btn-small" onClick={() => setSemitones(semitones - 1)} disabled={semitones <= -MAX_SEMITONES} aria-label="Lower the key">−</button>
                    <span>{semitones > 0 ? `+${semitones}` : semitones}</span>
                    <button className="btn btn-ghost btn-small" onClick={() => setSemitones(semitones + 1)} disabled={semitones >= MAX_SEMITONES} aria-label="Raise the key">+</button>
                    {semitones !== 0 && <button className="btn btn-ghost btn-small" onClick={() => setSemitones(0)}>Reset</button>}
                  </div>
                </div>
                <p className={`muted small ${semitones === 0 ? 'karaoke-tip' : ''}`}>
                  {semitones === 0
                    ? 'Move the song up or down in semitones to suit your voice. The speed stays the same.'
                    : `Playing ${Math.abs(semitones)} semitone${Math.abs(semitones) === 1 ? '' : 's'} ${semitones > 0 ? 'higher' : 'lower'} than the original.`}
                </p>
                <button className="btn btn-ghost" onClick={() => void download()} disabled={exporting}>
                  {exporting ? 'Preparing…' : 'Download track (.wav)'}
                </button>
              </div>
            </div>

            <div className="karaoke-lyrics result-panel">
              <LyricsPanel songKey={song!.lyricsKey} title={name} duration={player.duration} currentTime={time} onSeek={seek} />
            </div>
          </div>
        ) : (
          <div className="karaoke-main karaoke-empty">
            Upload a song or paste a YouTube link. Vocal and key controls, and synced lyrics, appear here.
          </div>
        )}
      </div>

      {tracks && (
        <MiniPlayer
          title={name}
          fallbackSubtitle={vocals === 0 ? 'Karaoke' : 'Karaoke with guide vocals'}
          artwork={song?.artwork}
          playing={player.playing}
          time={time}
          duration={player.duration}
          onToggle={player.toggle}
          onScrub={scrub}
        />
      )}
    </section>
  );
}
