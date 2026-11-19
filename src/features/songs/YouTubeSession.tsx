import { useState } from 'react';
import type { Vocabulary } from '../../audio/songAnalysis';
import { useAnimationFrame } from '../../audio/useMicrophone';
import { useSavedSongs } from '../../store/songs';
import { LiveAnalyzer } from './LiveAnalyzer';
import { useYouTubePlayer } from './useYouTubePlayer';

interface Props {
  videoId: string;
  vocabulary: Vocabulary;
  transpose: number;
}

export function YouTubeSession({ videoId, vocabulary, transpose }: Props) {
  const { containerRef, player, ready, playing, title, duration } = useYouTubePlayer(videoId);
  const [time, setTime] = useState(0);
  const [useTabAudio, setUseTabAudio] = useState(false);
  const saved = useSavedSongs().find((s) => s.source === 'youtube' && s.ref === videoId);

  useAnimationFrame(() => setTime(player.current?.getCurrentTime() ?? 0), playing);

  const seek = (t: number) => {
    player.current?.seekTo(t, true);
    player.current?.playVideo();
    setTime(t);
  };

  return (
    <>
      <div className="yt-frame" ref={containerRef} />

      <div className="card yt-panel">
        {saved ? (
          <p className="success-text small">Chords saved for this video. Press play and follow along.</p>
        ) : (
          <p className="muted small">
            Press <strong>Start listening</strong>, then play the video out loud. Chords appear in time with the video and are saved for next time.
          </p>
        )}
        <label className="toggle-row small">
          <input type="checkbox" checked={useTabAudio} onChange={(e) => setUseTabAudio(e.target.checked)} />
          <span>
            Use tab audio instead of the microphone
            <span className="muted"> · more accurate, works with headphones, Chrome or Edge on a computer</span>
          </span>
        </label>
      </div>

      <LiveAnalyzer
        key={useTabAudio ? 'tab' : 'mic'}
        input={useTabAudio ? 'current-tab' : 'mic'}
        vocabulary={vocabulary}
        transpose={transpose}
        name={title || saved?.name || 'YouTube video'}
        source="youtube"
        songRef={videoId}
        lyricsKey={`yt:${videoId}`}
        clock={() => player.current?.getCurrentTime() ?? 0}
        paused={!playing}
        currentTime={ready ? time : undefined}
        onSeek={seek}
        initialSegments={saved?.analysis.segments}
        durationHint={duration}
      />
    </>
  );
}
