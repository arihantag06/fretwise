import { useEffect, useRef } from 'react';

/** The page never scrolls; the content area (`.main`) does. */
export const scrollContentToTop = (behavior: ScrollBehavior = 'auto') =>
  document.querySelector('.main')?.scrollTo({ top: 0, behavior });

/** After the listener scrolls by hand, wait this long before following the song again. */
const RESUME_FOLLOW_MS = 3000;
/** Where the current item settles, as a share of the container's height from the top. */
const FOLLOW_POSITION = 0.35;

/**
 * Keeps item `active` in view inside its own scrolling container (never the page), like synced
 * lyrics in a music app. Following pauses briefly while the listener scrolls themselves.
 */
export function useFollowScroll(active: number) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const pausedUntil = useRef(0);

  useEffect(() => {
    const box = containerRef.current;
    const item = itemRefs.current[active];
    if (!box || !item || performance.now() < pausedUntil.current) return;
    box.scrollTo({ top: item.offsetTop - box.clientHeight * FOLLOW_POSITION, behavior: 'smooth' });
  }, [active]);

  const pause = () => {
    pausedUntil.current = performance.now() + RESUME_FOLLOW_MS;
  };

  return { containerRef, itemRefs, scrollHandlers: { onWheel: pause, onTouchMove: pause } };
}
