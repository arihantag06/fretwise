import { useSyncExternalStore } from 'react';
import type { SongAnalysis, Vocabulary } from '../audio/songAnalysis';

export type SongSource = 'file' | 'youtube' | 'live';

export interface SavedSong {
  id: string;
  name: string;
  source: SongSource;
  vocabulary: Vocabulary;
  savedAt: number;
  analysis: SongAnalysis;
  /** Stable identity for the source, e.g. the YouTube video ID. */
  ref?: string;
}

const STORAGE_KEY = 'fretwise.songs.v1';
const MAX_SAVED = 12;

function load(): SavedSong[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as SavedSong[];
  } catch {
    return [];
  }
}

let songs = load();
const listeners = new Set<() => void>();

function set(next: SavedSong[]) {
  songs = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(songs));
  } catch {
    // Storage full: keep the in-memory list for this session.
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useSavedSongs = () => useSyncExternalStore(subscribe, () => songs);

/** Saves an analysis, replacing any earlier one for the same source (by ref, or by name). */
export function saveSong(song: Omit<SavedSong, 'id' | 'savedAt'>) {
  const same = (s: SavedSong) => s.source === song.source && (song.ref ? s.ref === song.ref : s.name === song.name);
  const rest = songs.filter((s) => !same(s));
  const entry: SavedSong = { ...song, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, savedAt: Date.now() };
  set([entry, ...rest].slice(0, MAX_SAVED));
}

export const deleteSong = (id: string) => set(songs.filter((s) => s.id !== id));
