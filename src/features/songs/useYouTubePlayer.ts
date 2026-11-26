import { useEffect, useRef, useState } from 'react';

interface YTPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  destroy(): void;
  getVideoData?(): { title?: string };
}

interface YTPlayerOptions {
  videoId: string;
  host?: string;
  width?: string;
  height?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (e: { target: YTPlayer }) => void;
    onStateChange?: (e: { data: number; target: YTPlayer }) => void;
  };
}

interface YTNamespace {
  Player: new (el: HTMLElement, options: YTPlayerOptions) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/** States reported by the IFrame Player API. */
export const YT_STATE = { ended: 0, playing: 1, paused: 2, buffering: 3 } as const;
const STATE_PLAYING = YT_STATE.playing;
let api: Promise<YTNamespace> | null = null;

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  api ??= new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT!);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(script);
  });
  return api;
}

/** Embeds a video with YouTube's official IFrame Player API and exposes its playback clock. */
export function useYouTubePlayer(videoId: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [state, setState] = useState(-1);
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    // The API replaces this element with its iframe, so React never owns it.
    const mount = document.createElement('div');
    container.appendChild(mount);

    const refresh = (p: YTPlayer) => {
      setDuration(p.getDuration());
      setTitle((t) => t || p.getVideoData?.().title || '');
    };

    void loadApi().then((YT) => {
      if (cancelled) return;
      playerRef.current = new YT.Player(mount, {
        videoId,
        host: 'https://www.youtube-nocookie.com',
        width: '100%',
        height: '100%',
        playerVars: { rel: 0, playsinline: 1 },
        events: {
          onReady: (e) => {
            setReady(true);
            refresh(e.target);
          },
          onStateChange: (e) => {
            setPlaying(e.data === STATE_PLAYING);
            setState(e.data);
            refresh(e.target);
          },
        },
      });
    });

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
      container.innerHTML = '';
      setReady(false);
      setPlaying(false);
      setState(-1);
      setTitle('');
    };
  }, [videoId]);

  return { containerRef, player: playerRef, ready, playing, state, title, duration };
}
