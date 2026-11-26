import { useEffect, useRef, useSyncExternalStore } from 'react';

export type Feature = 'tuner' | 'chords' | 'detector' | 'trainer' | 'playalong' | 'songchords' | 'karaoke';

export const FEATURE_LABELS: Record<Feature, string> = {
  tuner: 'Tuner',
  chords: 'Chord library',
  detector: 'Chord detector',
  trainer: 'Strum trainer',
  playalong: 'Play along',
  songchords: 'Song chords',
  karaoke: 'Karaoke',
};

export interface Session {
  id: string;
  feature: Feature;
  startedAt: number;
  seconds: number;
  /** Strum trainer timing accuracy, 0..1. */
  accuracy?: number;
  detail?: string;
}

export interface PracticeState {
  sessions: Session[];
  learnedChords: string[];
  dailyGoalMinutes: number;
}

const STORAGE_KEY = 'fretwise.practice.v1';
const MIN_SESSION_SECONDS = 5;

function load(): PracticeState {
  const fallback: PracticeState = { sessions: [], learnedChords: [], dailyGoalMinutes: 20 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<PracticeState>) } : fallback;
  } catch {
    return fallback;
  }
}

let state = load();
const listeners = new Set<() => void>();

function setState(next: PracticeState) {
  state = next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const usePractice = () => useSyncExternalStore(subscribe, () => state);

export function logSession(session: Omit<Session, 'id'>) {
  if (session.seconds < MIN_SESSION_SECONDS) return;
  const id = `${session.startedAt}-${Math.random().toString(36).slice(2, 8)}`;
  setState({ ...state, sessions: [...state.sessions, { ...session, id }] });
}

export function toggleLearned(key: string) {
  const learned = state.learnedChords.includes(key)
    ? state.learnedChords.filter((k) => k !== key)
    : [...state.learnedChords, key];
  setState({ ...state, learnedChords: learned });
}

export const setDailyGoal = (minutes: number) => setState({ ...state, dailyGoalMinutes: minutes });
export const resetPractice = () => setState({ sessions: [], learnedChords: [], dailyGoalMinutes: state.dailyGoalMinutes });

/** Records time spent while `active` is true as one session. */
export function usePracticeTimer(feature: Feature, active: boolean, extra?: () => Partial<Session>) {
  const extraRef = useRef(extra);
  extraRef.current = extra;
  useEffect(() => {
    if (!active) return;
    const startedAt = Date.now();
    return () => {
      logSession({ feature, startedAt, seconds: Math.round((Date.now() - startedAt) / 1000), ...extraRef.current?.() });
    };
  }, [feature, active]);
}

export const dayKey = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export function secondsByDay(sessions: Session[]) {
  const map = new Map<string, number>();
  for (const s of sessions) map.set(dayKey(s.startedAt), (map.get(dayKey(s.startedAt)) ?? 0) + s.seconds);
  return map;
}

/** Consecutive days with practice, ending today (or yesterday if nothing yet today). */
export function currentStreak(sessions: Session[], now = Date.now()) {
  const days = secondsByDay(sessions);
  const cursor = new Date(now);
  if (!days.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (days.has(dayKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export const formatDuration = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${seconds}s`;
};
