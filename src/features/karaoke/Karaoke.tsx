import { type FormEvent, useEffect, useRef, useState } from 'react';
import { getAudioContext } from '../../audio/context';
import { useAnimationFrame } from '../../audio/useMicrophone';
import { MDX } from '../../audio/mdx';
import { renderMix } from '../../audio/pitchShiftNode';
import { type RemovalMethod, type VocalRemovalRequest, type VocalRemovalResponse } from '../../audio/vocalRemover';
import { encodeWav } from '../../audio/wav';
import { usePracticeTimer } from '../../store/practice';
import { LyricsPanel } from '../songs/LyricsPanel';
import { MiniPlayer } from '../songs/MiniPlayer';
import { youtubeId } from '../songs/youtube';
import { fetchYouTubeAudio } from './downloadServer';
import { DownloadServerSettings } from './DownloadServerSettings';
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

interface Song {
  name: string;
  /** Lyrics are shared with the Songs page: by file name, or `yt:<id>` for videos. */
  lyricsKey: string;
  artwork?: string;
}

const MONO_ERROR = 'This recording is mono, so the Quick method can\'t tell the voice from the instruments. Use the AI method instead.';

/** Stereo at the model's sample rate, so the original and the instrumental line up sample for sample. */
async function toModelFormat(buffer: AudioBuffer): Promise<AudioBuffer> {
  if (buffer.sampleRate === MDX.sampleRate && buffer.numberOfChannels === 2) return buffer;
  const offline = new OfflineAudioContext(2, Math.ceil(buffer.duration * MDX.sampleRate), MDX.sampleRate);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  return offline.startRendering();
}
export function Karaoke() {
  const [mode, setMode] = useState<'file' | 'youtube'>('file');
  const [link, setLink] = useState('');
  const [song, setSong] = useState<Song | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<{ stage: 'model' | 'separating'; value: number; gpu?: boolean }>({ stage: 'separating', value: 0 });
  const [error, setError] = useState<string | null>(null);
  const [tracks, setTracks] = useState<{ original: AudioBuffer; instrumental: AudioBuffer } | null>(null);
  const [vocals, setVocals] = useState(0);
  const [semitones, setSemitones] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [time, setTime] = useState(0);
  const [method, setMethod] = useState<RemovalMethod>('ai');
  const [capture, setCapture] = useState<{ id: string; artwork: string; reason?: string } | null>(null);
  /** Kept alive between songs so the AI model is only loaded once. */
  const workerRef = useRef<Worker | null>(null);
  const busy = useRef(false);
  const originalRef = useRef<AudioBuffer | null>(null);
  const loadId = useRef(0);
  const name = song?.name ?? '';

  const player = useKaraokePlayer(tracks, vocals, semitones);
  usePracticeTimer('karaoke', player.playing, () => ({ detail: name }));
  useAnimationFrame(() => setTime(player.position()), player.playing);

  useEffect(() => () => workerRef.current?.terminate(), []);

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
    }
    const id = ++loadId.current;
    setCapture(null);
    setSong(next);
    setTracks(null);
    setError(null);
    setTime(0);
    setStatus(status);
    return () => loadId.current === id;
  };

  const loadFile = (file: File) => {
    const name = file.name.replace(/\.[^.]+$/, '');
    const current = begin({ name, lyricsKey: name }, 'decoding');
    setSemitones(0);
    void file.arrayBuffer().then((data) => current() && separate(data, current));
  };

  const loadYouTube = async (e: FormEvent) => {
    e.preventDefault();
    const id = youtubeId(link);
    if (!id) return fail('Paste a full YouTube video link, e.g. https://www.youtube.com/watch?v=…');
    getAudioContext();
    const artwork = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    const current = begin({ name: 'YouTube video', lyricsKey: `yt:${id}`, artwork }, 'downloading');
    setSemitones(0);
    // Static hosts (e.g. Vercel) can't download unless a home server is set up; without one, the
    // song is recorded from the tab instead.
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
    setStatus('decoding');
    const data = await res.arrayBuffer();
    if (current()) await separate(data, current);
  };

  const onRecorded = (id: string, artwork: string) => (data: ArrayBuffer, title: string) => {
    const current = begin({ name: title || 'YouTube video', lyricsKey: `yt:${id}`, artwork }, 'decoding');
    void separate(data, current);
  };

  const separate = async (data: ArrayBuffer, current: () => boolean) => {
    let decoded: AudioBuffer;
    try {
      decoded = await getAudioContext().decodeAudioData(data);
    } catch {
      return current() && fail('This audio could not be decoded. Try MP3, WAV, M4A or OGG.');
    }
    if (!current()) return;
    if (decoded.duration > MAX_MINUTES * 60) return fail(`Please use a song shorter than ${MAX_MINUTES} minutes.`);
    originalRef.current = await toModelFormat(decoded);
    if (current()) removeVocals(originalRef.current, method, current);
  };

  const removeVocals = (original: AudioBuffer, using: RemovalMethod, current: () => boolean) => {
    const worker = (workerRef.current ??= new Worker(new URL('../../audio/vocalRemover.worker.ts', import.meta.url), { type: 'module' }));
    busy.current = true;
    setStatus('separating');
    setProgress({ stage: 'separating', value: 0 });
    worker.onmessage = (e: MessageEvent<VocalRemovalResponse>) => {
      if (!current()) return;
      const msg = e.data;
      if (msg.type === 'progress') return setProgress({ stage: msg.stage, value: msg.value, gpu: msg.gpu });
      busy.current = false;
      if (msg.type === 'mono') return fail(MONO_ERROR);
      if (msg.type === 'error') return fail(msg.message);
      const instrumental = new AudioBuffer({ numberOfChannels: 2, length: original.length, sampleRate: original.sampleRate });
      instrumental.copyToChannel(msg.left as Float32Array<ArrayBuffer>, 0);
      instrumental.copyToChannel(msg.right as Float32Array<ArrayBuffer>, 1);
      setTracks({ original, instrumental });
      setStatus('ready');
    };
    worker.onerror = () => {
      busy.current = false;
      worker.terminate();
      workerRef.current = null;
      fail('Removing the vocals failed. Try the Quick method instead.');
    };
    const left = original.getChannelData(0).slice();
    const right = original.getChannelData(1).slice();
    const request: VocalRemovalRequest = { method: using, left, right, sampleRate: original.sampleRate };
    worker.postMessage(request, [left.buffer, right.buffer]);
  };

  const changeMethod = (next: RemovalMethod) => {
    setMethod(next);
    const original = originalRef.current;
    if (!original || !song) return;
    removeVocals(original, next, begin(song, 'separating'));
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
      <div className="karaoke-grid">
        <div className="karaoke-side">
          <header className="page-head">
            <h2>Karaoke</h2>
            <p className="muted">Turn any song into a karaoke track. The lead vocal is removed on your device, and synced lyrics scroll along as you sing.</p>
          </header>

          <div className="segmented">
            <button className={mode === 'file' ? 'active' : ''} onClick={() => setMode('file')}>Upload file</button>
            <button className={mode === 'youtube' ? 'active' : ''} onClick={() => setMode('youtube')}>YouTube link</button>
          </div>

          {mode === 'file' ? (
            <label className="card dropzone">
              <input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = ''; }} />
              <span className="drop-title">{song && !song.artwork ? song.name : 'Upload a song'}</span>
              <span className="muted small">MP3, WAV, M4A, OGG or FLAC up to {MAX_MINUTES} minutes. Nothing is uploaded.</span>
            </label>
          ) : (
            <form className="card link-form karaoke-link" onSubmit={loadYouTube}>
              <input
                type="url"
                placeholder="Paste a YouTube link, e.g. https://www.youtube.com/watch?v=…"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              <button className="btn btn-primary" type="submit" disabled={status === 'downloading'}>Make karaoke</button>
              <span className="muted small">Songs up to {MAX_MINUTES} minutes.</span>
            </form>
          )}

          {mode === 'youtube' && !import.meta.env.DEV && <DownloadServerSettings />}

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
              <button className={method === 'ai' ? 'active' : ''} onClick={() => changeMethod('ai')}>AI (best)</button>
              <button className={method === 'stereo' ? 'active' : ''} onClick={() => changeMethod('stereo')}>Quick</button>
            </div>
            <span className="muted small">
              {method === 'ai'
                ? `Separates the voice with an AI model running on your device. The ${Math.round(MDX.bytes / 1e6)} MB model downloads once.`
                : 'Instant, but only works when the singer is in the middle of a wide stereo mix.'}
            </span>
          </div>

          {(status === 'downloading' || status === 'decoding' || status === 'separating') && (
            <div className="card">
              <div className="row-between small">
                <span>
                  {status === 'separating'
                    ? progress.stage === 'model' ? 'Downloading the AI model (one time only)…' : 'Removing vocals…'
                    : status === 'downloading' ? 'Downloading from YouTube…' : 'Reading audio…'}
                </span>
                <span className="muted">{status === 'separating' ? `${Math.round(progress.value * 100)}%` : ''}</span>
              </div>
              <div className="progress-track">
                <div
                  className={`progress-fill ${status === 'downloading' ? 'indeterminate' : ''}`}
                  style={status === 'downloading' ? undefined : { width: `${status === 'decoding' ? 5 : progress.value * 100}%` }}
                />
              </div>
              {status === 'separating' && progress.stage === 'separating' && progress.gpu === false && (
                <span className="muted small">Your browser can't use the graphics card for this, so it runs on the processor and takes a few minutes.</span>
              )}
            </div>
          )}
          {error && <p className="error">{error}</p>}

          {tracks && (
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
                <p className="muted small">
                  Works best on studio recordings with the singer in the middle of the mix. Backing vocals and reverb that are spread wide may still come through.
                </p>
              )}
            </div>
          )}

          {tracks && (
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
              <p className="muted small">
                {semitones === 0
                  ? 'Move the song up or down in semitones to suit your voice. The speed stays the same.'
                  : `Playing ${Math.abs(semitones)} semitone${Math.abs(semitones) === 1 ? '' : 's'} ${semitones > 0 ? 'higher' : 'lower'} than the original.`}
              </p>
              <button className="btn btn-ghost" onClick={() => void download()} disabled={exporting}>
                {exporting ? 'Preparing…' : 'Download track (.wav)'}
              </button>
            </div>
          )}
        </div>

        {tracks && (
          <div className="karaoke-lyrics result-panel">
            <LyricsPanel songKey={song!.lyricsKey} title={name} duration={player.duration} currentTime={time} onSeek={seek} />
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
