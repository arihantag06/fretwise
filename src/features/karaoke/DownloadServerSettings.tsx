import { type FormEvent, useEffect, useState } from 'react';
import { getDownloadServer, normalizeServer, pingDownloadServer, setDownloadServer } from './downloadServer';

type Check = 'idle' | 'checking' | 'ok' | 'unreachable' | 'invalid';

const MESSAGES: Record<Exclude<Check, 'idle'>, string> = {
  checking: 'Checking…',
  ok: 'Connected. YouTube songs download through your computer.',
  unreachable: 'Not reachable. A sleeping Render server takes about a minute to wake up, so try Check again. A trycloudflare.com address changes each time npm run yt-server restarts.',
  invalid: 'That doesn\'t look like an address. Paste a link like https://fretwise-yt.onrender.com.',
};

/** Lets a deployed copy of the app download YouTube audio through `npm run yt-server` on the user's own computer. */
export function DownloadServerSettings() {
  const [saved, setSaved] = useState(getDownloadServer);
  const [draft, setDraft] = useState(saved ?? '');
  const [check, setCheck] = useState<Check>('idle');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!saved) return;
    const ctrl = new AbortController();
    setCheck('checking');
    void pingDownloadServer(saved, ctrl.signal).then((ok) => !ctrl.signal.aborted && setCheck(ok ? 'ok' : 'unreachable'));
    return () => ctrl.abort();
  }, [saved, attempt]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    const origin = normalizeServer(draft);
    if (draft.trim() && !origin) return setCheck('invalid');
    setDownloadServer(origin);
    setDraft(origin ?? '');
    setSaved(origin);
    setAttempt((n) => n + 1);
    if (!origin) setCheck('idle');
  };

  const forget = () => {
    setDownloadServer(null);
    setDraft('');
    setSaved(null);
    setCheck('idle');
  };

  return (
    <details className="card karaoke-server" open={!!saved}>
      <summary>Home download server {check === 'ok' ? '· connected' : ''}</summary>
      <p className="muted small">
        Online, YouTube blocks downloads from web hosts, so songs are recorded from this tab instead. To download them
        directly, paste the address of your download server: the Render service from this repo&apos;s{' '}
        <code>render.yaml</code>, or <code>npm run yt-server</code> on your own computer.
      </p>
      <form className="link-form" onSubmit={save}>
        <input
          type="text"
          inputMode="url"
          placeholder="https://fretwise-yt.onrender.com"
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setCheck('idle'); }}
        />
        <button className="btn" type="submit">{saved && normalizeServer(draft) === saved ? 'Check' : 'Save'}</button>
        {saved && <button className="btn" type="button" onClick={forget}>Remove</button>}
      </form>
      {check !== 'idle' && <p className={`small ${check === 'ok' ? '' : 'muted'}`} role="status">{MESSAGES[check]}</p>}
    </details>
  );
}
