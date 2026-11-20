import { useState } from 'react';
import type { Vocabulary } from '../../audio/songAnalysis';
import { useAnimationFrame } from '../../audio/useMicrophone';
import { Icon } from '../../components/Icon';
import { Tooltip } from '../../components/Tooltip';
import { useSavedSongs } from '../../store/songs';
import { LiveAnalyzer } from './LiveAnalyzer';
import { MiniPlayer } from './MiniPlayer';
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
  const scrub = (t: number) => {
    player.current?.seekTo(t, true);
    setTime(t);
  };
  const toggle = () => (playing ? player.current?.pauseVideo() : player.current?.playVideo());

  return (
    <>
      <div className="yt-frame" ref={containerRef} />

      <LiveAnalyzer
        controls={(
          <>
            <Tooltip text="Listen to this tab's audio instead of the microphone. More accurate and works with headphones; needs Chrome or Edge on a computer." align="end">
              <button className={`toggle-chip ${useTabAudio ? 'on' : ''}`} aria-pressed={useTabAudio} onClick={() => setUseTabAudio(!useTabAudio)}>
                <span className="toggle-dot" />
                Tab audio
              </button>
            </Tooltip>
            <Tooltip
              text={saved
                ? 'Chords are saved for this video. Press play and follow along, or listen again to improve them.'
                : 'Press Start listening, then play the video out loud. Chords appear in time with the video and are saved for next time.'}
              align="end"
            >
              <button className="icon-btn info-btn" aria-label="How it works"><Icon name="info" size={18} /></button>
            </Tooltip>
          </>
        )}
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

      {ready && (
        <MiniPlayer
          title={title || saved?.name || 'YouTube video'}
          fallbackSubtitle="YouTube"
          artwork={`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`}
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
