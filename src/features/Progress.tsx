import { Dropdown } from '../components/Dropdown';
import {
  FEATURE_LABELS, type Feature, currentStreak, dayKey, formatDuration, resetPractice,
  secondsByDay, setDailyGoal, usePractice,
} from '../store/practice';

const GOALS = [5, 10, 15, 20, 30, 45, 60];

export function Progress() {
  const { sessions, learnedChords, dailyGoalMinutes } = usePractice();
  const now = Date.now();
  const byDay = secondsByDay(sessions);
  const today = byDay.get(dayKey(now)) ?? 0;
  const total = sessions.reduce((sum, s) => sum + s.seconds, 0);
  const streak = currentStreak(sessions, now);
  const goalFraction = Math.min(1, today / (dailyGoalMinutes * 60));

  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - (6 - i));
    return { label: d.toLocaleDateString(undefined, { weekday: 'short' }), seconds: byDay.get(dayKey(d.getTime())) ?? 0 };
  });
  const weekMax = Math.max(dailyGoalMinutes * 60, ...week.map((d) => d.seconds));

  const byFeature = (Object.keys(FEATURE_LABELS) as Feature[])
    .map((f) => ({ f, seconds: sessions.filter((s) => s.feature === f).reduce((a, s) => a + s.seconds, 0) }))
    .sort((a, b) => b.seconds - a.seconds);
  const featureMax = Math.max(1, ...byFeature.map((x) => x.seconds));

  const accuracies = sessions.flatMap((s) => (s.accuracy === undefined ? [] : [s.accuracy]));
  const bestAccuracy = accuracies.length ? Math.max(...accuracies) : null;
  const recent = [...sessions].reverse().slice(0, 8);

  const ring = 2 * Math.PI * 52;

  return (
    <section className="page">
      <header className="page-head">
        <h2>Progress</h2>
        <p className="muted">Practice time is recorded automatically while you use each tool.</p>
      </header>

      <div className="desk-grid progress-grid">
        <div className="card goal-card">
          <svg viewBox="0 0 120 120" className="goal-ring" aria-hidden>
            <circle cx="60" cy="60" r="52" className="ring-track" />
            <circle
              cx="60" cy="60" r="52" className="ring-fill"
              strokeDasharray={ring} strokeDashoffset={ring * (1 - goalFraction)}
              transform="rotate(-90 60 60)"
            />
            <text x="60" y="58" textAnchor="middle" className="ring-value">{Math.round(today / 60)}</text>
            <text x="60" y="76" textAnchor="middle" className="ring-label">of {dailyGoalMinutes} min</text>
          </svg>
          <div>
            <h3>{goalFraction >= 1 ? "Today's goal complete!" : "Today's goal"}</h3>
            <div className="inline-field">
              Daily goal
              <Dropdown
                label="Daily goal"
                value={dailyGoalMinutes}
                options={GOALS.map((g) => ({ value: g, label: `${g} minutes` }))}
                onChange={setDailyGoal}
              />
            </div>
          </div>
        </div>

        <div className="stat-grid">
          <div className="card stat"><span className="stat-value">{streak}</span><span className="muted small">day streak</span></div>
          <div className="card stat"><span className="stat-value">{formatDuration(total)}</span><span className="muted small">total practice</span></div>
          <div className="card stat"><span className="stat-value">{learnedChords.length}</span><span className="muted small">chords learned</span></div>
          <div className="card stat">
            <span className="stat-value">{bestAccuracy === null ? '—' : `${Math.round(bestAccuracy * 100)}%`}</span>
            <span className="muted small">best strum accuracy</span>
          </div>
        </div>

        <div className="card progress-week">
          <h3>Last 7 days</h3>
          <div className="week-chart">
            {week.map((d, i) => (
              <div key={i} className="week-col" title={formatDuration(d.seconds)}>
                <div className="week-bar-wrap">
                  <div className="goal-line" style={{ bottom: `${((dailyGoalMinutes * 60) / weekMax) * 100}%` }} />
                  <div className="week-bar" style={{ height: `${(d.seconds / weekMax) * 100}%` }} />
                </div>
                <span className="small muted">{d.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card progress-features">
          <h3>Where your time goes</h3>
          {byFeature.map(({ f, seconds }) => (
            <div key={f} className="feature-row">
              <span>{FEATURE_LABELS[f]}</span>
              <div className="feature-track"><div className="feature-fill" style={{ width: `${(seconds / featureMax) * 100}%` }} /></div>
              <span className="muted small">{formatDuration(seconds)}</span>
            </div>
          ))}
        </div>

        <div className="card progress-sessions">
          <div className="row-between">
            <h3>Recent sessions</h3>
            {sessions.length > 0 && (
              <button
                className="btn btn-ghost btn-small"
                onClick={() => { if (confirm('Delete all practice history and learned chords?')) resetPractice(); }}
              >
                Reset data
              </button>
            )}
          </div>
          {recent.length === 0 ? (
            <p className="muted small">No sessions yet. Tune up, open a chord, or start the trainer and your practice will show up here.</p>
          ) : (
            <ul className="session-list">
              {recent.map((s) => (
                <li key={s.id}>
                  <span>{FEATURE_LABELS[s.feature]}</span>
                  <span className="muted small">
                    {new Date(s.startedAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                    {s.detail ? ` · ${s.detail}` : ''}
                    {s.accuracy !== undefined ? ` · ${Math.round(s.accuracy * 100)}% accuracy` : ''}
                  </span>
                  <span>{formatDuration(s.seconds)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
