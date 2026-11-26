import { useEffect, useRef, useState } from 'react';
import { fmtTime } from '../songs/ResultView';
import { YT_STATE, useYouTubePlayer } from '../songs/useYouTubePlayer';

interface Props {
  videoId: string;
  maxSeconds: number;
  /** Why the server couldn't download the song, if it tried. */
  reason?: string;
  onRecorded: (audio: ArrayBuffer, title: string) => void;
}

interface Recording {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  /** Seconds of the video captured so far, counted only while it plays. */
  recorded: number;
  resumedAt: number | null;
}

/** Recorded audio may drift this far from the video before it counts as a skip. */
const MAX_DRIFT_SECONDS = 2.5;

const canCapture = () =>
  typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia) && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

/**
 * Records a YouTube video's sound from this tab while it plays once, for when there's no server
 * to download it (e.g. a static deployment). Needs tab audio capture: Chrome or Edge on a computer.
 */
export function TabCapture({ videoId, maxSeconds, reason, onRecorded }: Props) {
  const { containerRef, player, ready, state, title, duration } = useYouTubePlayer(videoId);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recording | null>(null);
  const titleRef = useRef(title);
  titleRef.current = title;
  const tooLong = duration > maxSeconds;

  const stop = (keep: boolean) => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    setRecording(false);
    r.recorder.onstop = keep
      ? async () => onRecorded(await new Blob(r.chunks, { type: r.recorder.mimeType }).arrayBuffer(), titleRef.current)
      : null;
    if (r.recorder.state !== 'inactive') r.recorder.stop();
    r.stream.getTracks().forEach((t) => t.stop());
    if (!keep) player.current?.pauseVideo();
  };

  const start = async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
      } as DisplayMediaStreamOptions);
    } catch {
      return setError('Sharing was cancelled. Press Record again and choose this tab.');
    }
    stream.getVideoTracks().forEach((t) => t.stop());
    const audio = stream.getAudioTracks();
    if (!audio.length) {
      stream.getTracks().forEach((t) => t.stop());
      return setError('No sound was shared. Choose this tab and keep "Also share tab audio" switched on.');
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(new MediaStream(audio), { mimeType, audioBitsPerSecond: 256_000 });
    const r: Recording = { stream, recorder, chunks: [], recorded: 0, resumedAt: null };
    recorder.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
    audio[0].addEventListener('ended', () => {
      if (rec.current === r) {
        stop(false);
        setError('Sharing stopped before the song finished. Press Record to start again.');
      }
    });
    rec.current = r;
    setElapsed(0);
    setRecording(true);
    player.current?.seekTo(0, true);
    player.current?.playVideo();
  };

  // The recording follows the video: it runs only while the video plays, so pauses and buffering
  // leave no gaps and the audio stays in time with the video (and its lyrics).
  useEffect(() => {
    const r = rec.current;
    if (!r) return;
    const now = performance.now();
    if (state === YT_STATE.playing) {
      if (r.recorder.state === 'inactive') r.recorder.start(1000);
      else if (r.recorder.state === 'paused') r.recorder.resume();
      r.resumedAt = now;
      return;
    }
    if (r.resumedAt !== null) r.recorded += (now - r.resumedAt) / 1000;
    r.resumedAt = null;
    if (r.recorder.state === 'recording') r.recorder.pause();
    if (state === YT_STATE.ended) stop(true);
  }, [state]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      const r = rec.current;
      const video = player.current?.getCurrentTime() ?? 0;
      if (!r) return;
      const recorded = r.recorded + (r.resumedAt === null ? 0 : (performance.now() - r.resumedAt) / 1000);
      setElapsed(video);
      if (Math.abs(video - recorded) > MAX_DRIFT_SECONDS) {
        stop(false);
        setError('The video skipped, so the recording would be out of sync. Press Record and let it play through without seeking.');
      }
    }, 500);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => () => stop(false), []);

  return (
    <div className="card karaoke-capture">
      <div className="yt-frame" ref={containerRef} />
      {!canCapture() ? (
        <p className="error">
          This version of Fretwise can't download YouTube songs, and recording them from the tab needs Chrome or Edge on a computer. Upload the song as a file instead.
        </p>
      ) : tooLong ? (
        <p className="error">Please pick a video shorter than {maxSeconds / 60} minutes.</p>
      ) : recording ? (
        <>
          <div className="row-between small">
            <span>Recording… let the video play to the end</span>
            <span className="muted">{fmtTime(elapsed)} / {fmtTime(duration)}</span>
          </div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${duration ? (elapsed / duration) * 100 : 0}%` }} /></div>
          <button className="btn btn-ghost" onClick={() => stop(false)}>Cancel</button>
        </>
      ) : (
        <>
          <p className="muted small">
            {reason ? `${reason} ` : ''}Fretwise can record the song from this tab instead: it plays once from the start{duration ? ` (${fmtTime(duration)})` : ''}, then the vocals are removed as usual.
            When asked, choose <strong>this tab</strong> and keep <strong>Also share tab audio</strong> on.
          </p>
          <button className="btn btn-primary" onClick={() => void start()} disabled={!ready}>Record from this tab</button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
