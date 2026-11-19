import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'fretwise.lyrics.v1';

function load(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

let lyrics = load();
const listeners = new Set<() => void>();

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Lyrics the user has added for a song, as plain text or LRC. Stored only on this device. */
export const useLyrics = (songKey: string) => useSyncExternalStore(subscribe, () => lyrics[songKey]);

export function setLyrics(songKey: string, text: string | null) {
  const next = { ...lyrics };
  if (text?.trim()) next[songKey] = text;
  else delete next[songKey];
  lyrics = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lyrics));
  } catch {
    // Storage full: keep the in-memory copy for this session.
  }
  listeners.forEach((l) => l());
}
