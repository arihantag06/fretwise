import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'fretwise.theme';
const THEME_COLORS: Record<Theme, string> = { light: '#faf3ea', dark: '#1a140f' };
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

let pref: ThemePref = (localStorage.getItem(KEY) as ThemePref | null) ?? 'system';

const resolve = (): Theme => (pref === 'system' ? (media.matches ? 'dark' : 'light') : pref);

function apply() {
  const theme = resolve();
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
  listeners.forEach((l) => l());
}

media.addEventListener('change', apply);
apply();

export function setThemePref(next: ThemePref) {
  pref = next;
  localStorage.setItem(KEY, next);
  apply();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, () => `${pref}|${resolve()}`);
  const [p, t] = snapshot.split('|') as [ThemePref, Theme];
  return { pref: p, theme: t };
}
