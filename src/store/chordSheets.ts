import { useSyncExternalStore } from 'react';
import type { ChordSheet } from '../chordsheet/common';

const STORAGE_KEY = 'fretwise.chordsheets.v1';

function load(): Record<string, ChordSheet> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, ChordSheet>;
  } catch {
    return {};
  }
}

let sheets = load();
const listeners = new Set<() => void>();

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The chord sheet picked for a song. Stored only on this device. */
export const useChordSheet = (songKey: string) => useSyncExternalStore(subscribe, () => sheets[songKey]);

export function setChordSheet(songKey: string, sheet: ChordSheet | null) {
  const next = { ...sheets };
  if (sheet) next[songKey] = sheet;
  else delete next[songKey];
  sheets = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sheets));
  } catch {
    // Storage full: keep the in-memory copy for this session.
  }
  listeners.forEach((l) => l());
}
