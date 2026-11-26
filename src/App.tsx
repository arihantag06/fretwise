import { type ComponentType, useEffect, useState } from 'react';
import { Icon, type IconName } from './components/Icon';
import { scrollContentToTop } from './components/scroll';
import { ChordDetector } from './features/ChordDetector';
import { ChordLibrary } from './features/ChordLibrary';
import { PlayAlong } from './features/PlayAlong';
import { Progress } from './features/Progress';
import { StrumTrainer } from './features/StrumTrainer';
import { Tuner } from './features/Tuner';
import { Karaoke } from './features/karaoke/Karaoke';
import { SongChords } from './features/songs/SongChords';
import { currentStreak, dayKey, formatDuration, secondsByDay, usePractice } from './store/practice';
import { type ThemePref, setThemePref, useTheme } from './theme';

const TABS = [
  { id: 'songs', label: 'Songs', icon: 'songs', Component: SongChords, primary: true },
  { id: 'tuner', label: 'Tuner', icon: 'tuner', Component: Tuner, primary: true },
  { id: 'chords', label: 'Chords', icon: 'chords', Component: ChordLibrary, primary: true },
  { id: 'trainer', label: 'Practice', icon: 'trainer', Component: StrumTrainer, primary: true },
  { id: 'detect', label: 'Chord detector', icon: 'detect', Component: ChordDetector, primary: false },
  { id: 'play', label: 'Play along', icon: 'play', Component: PlayAlong, primary: false },
  { id: 'karaoke', label: 'Karaoke', icon: 'karaoke', Component: Karaoke, primary: false },
  { id: 'progress', label: 'Progress', icon: 'progress', Component: Progress, primary: false },
] as const satisfies readonly { id: string; label: string; icon: IconName; primary: boolean; Component: ComponentType }[];

type TabId = (typeof TABS)[number]['id'];

const THEME_OPTIONS: { id: ThemePref; label: string; icon: IconName }[] = [
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
  { id: 'system', label: 'Auto', icon: 'system' },
];

const tabFromHash = (): TabId => {
  const id = window.location.hash.slice(1);
  return TABS.some((t) => t.id === id) ? (id as TabId) : 'songs';
};

export function App() {
  const [tab, setTab] = useState<TabId>(tabFromHash);
  const [moreOpen, setMoreOpen] = useState(false);
  const { sessions } = usePractice();
  const { pref, theme } = useTheme();

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMoreOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const go = (id: TabId) => {
    window.location.hash = id;
    setTab(id);
    setMoreOpen(false);
    scrollContentToTop();
  };

  const active = TABS.find((t) => t.id === tab)!;
  const todaySeconds = secondsByDay(sessions).get(dayKey(Date.now())) ?? 0;
  const streak = currentStreak(sessions);
  const nextTheme: ThemePref = theme === 'dark' ? 'light' : 'dark';

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => go('songs')}>
          <span className="brand-mark">F</span>
          <span className="brand-name">Fretwise</span>
        </button>
        <nav className="desktop-nav" aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} className={`desktop-tab ${t.id === tab ? 'active' : ''}`} onClick={() => go(t.id)}>
              <Icon name={t.icon} size={18} />
              {t.label}
            </button>
          ))}
        </nav>
        <div className="topbar-actions">
          <button className="today-badge" onClick={() => go('progress')} title="Today's practice and streak">
            <Icon name="flame" size={16} />
            <span>{streak}</span>
            <span className="badge-sep" />
            <span>{formatDuration(todaySeconds)}</span>
          </button>
          <button
            className="icon-btn"
            onClick={() => setThemePref(nextTheme)}
            aria-label={`Switch to ${nextTheme} mode`}
            title={`Switch to ${nextTheme} mode`}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} />
          </button>
        </div>
      </header>

      <main className="main">
        <active.Component key={active.id} />
      </main>

      <nav className="bottom-nav" aria-label="Sections">
        {TABS.filter((t) => t.primary).map((t) => (
          <button key={t.id} className={`nav-item ${t.id === tab ? 'active' : ''}`} onClick={() => go(t.id)}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
          </button>
        ))}
        <button className={`nav-item ${!active.primary || moreOpen ? 'active' : ''}`} onClick={() => setMoreOpen(true)}>
          <Icon name="more" />
          <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="sheet-backdrop" onClick={() => setMoreOpen(false)}>
          <div className="sheet" role="dialog" aria-label="More" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="row-between">
              <h3>More</h3>
              <button className="icon-btn" onClick={() => setMoreOpen(false)} aria-label="Close"><Icon name="close" /></button>
            </div>
            <div className="sheet-list">
              {TABS.filter((t) => !t.primary).map((t) => (
                <button key={t.id} className={`sheet-item ${t.id === tab ? 'active' : ''}`} onClick={() => go(t.id)}>
                  <span className="sheet-icon"><Icon name={t.icon} /></span>
                  {t.label}
                </button>
              ))}
            </div>
            <h3>Appearance</h3>
            <div className="segmented full">
              {THEME_OPTIONS.map((o) => (
                <button key={o.id} className={pref === o.id ? 'active' : ''} onClick={() => setThemePref(o.id)}>
                  <Icon name={o.icon} size={16} /> {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
