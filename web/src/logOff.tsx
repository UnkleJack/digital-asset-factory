import { useState } from 'react';
import { api, ApiError, errorText } from './api.ts';
import { Modal } from './ui.tsx';
import { SUITE_NAME } from '../../src/core/brand.ts';

/**
 * Log off (owner, 2026-12-13): stops the app server for good, so the next start, such as after a git pull,
 * runs fresh code. Lives at the bottom of the left menu. Asks first, warns about running jobs, then shows a
 * plain "it's off" screen, since nothing else can load once the server is gone.
 */

interface Info { available: boolean; running: { id: string; type: string; updated_at: string }[]; queued: number; startedAt: string }
type Phase = 'closed' | 'asking' | 'stopping' | 'off' | 'still-on' | 'came-back';

const jobName = (t: string) => t.replace(/_/g, ' ');

export function LogOffButton({ wide }: { wide: boolean }) {
  const [phase, setPhase] = useState<Phase>('closed');
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);

  const open = async () => {
    setPhase('asking');
    setError(null);
    setForce(false);
    setInfo(null);
    try {
      setInfo(await api<Info>('/system/log-off'));
    } catch (e) {
      setError(errorText(e));
    }
  };

  /** Watches /api/health until the server is gone (off), restarted by something else (came back), or still up after 45 s. */
  const watch = async (startedAt: string) => {
    let misses = 0;
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const r = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(1500) });
        const h = r.ok ? await r.json() : null;
        misses = 0;
        if (h?.startedAt && h.startedAt !== startedAt) return setPhase('came-back');
      } catch {
        if (++misses >= 2) return setPhase('off');
      }
    }
    setPhase('still-on');
  };

  const logOff = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ startedAt: string }>('/system/log-off', { body: { confirm: true, force } });
      setPhase('stopping');
      void watch(r.startedAt);
    } catch (e) {
      // A job started while the box was open: show the fresh list.
      if (e instanceof ApiError && e.code === 'jobs_running') setInfo(await api<Info>('/system/log-off').catch(() => info));
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const running = info?.running ?? [];
  const blocked = !info || !info.available || (running.length > 0 && !force);

  return (
    <>
      <button type="button" className="logoff-btn" onClick={open} title={`Log off: stop the ${SUITE_NAME} server`}>
        <span className="ico" aria-hidden="true">⏻</span>
        {wide ? <span className="lbl">Log off</span> : <span className="sr-only">Log off</span>}
      </button>

      {phase === 'asking' && (
        <Modal title={`Log off ${SUITE_NAME}?`} onClose={() => setPhase('closed')} footer={<>
          <button type="button" onClick={() => setPhase('closed')}>Cancel</button>
          <button type="button" className="danger" disabled={blocked || busy} onClick={logOff}>{busy && <span className="spinner" />}Log off</button>
        </>}>
          <p>This stops the server. Nothing keeps running in the background, so the next start is a fresh one (good for right after a <code>git pull</code>).</p>
          <p className="small muted">To start again, open {SUITE_NAME} from Applications or Spotlight. On a Mac with the background service, it also starts by itself the next time you log in.</p>
          {!info && !error && <p className="small muted">Checking for running jobs…</p>}
          {info && !info.available && <p className="small">Log off isn't available in this copy of the app (it only works in the running app, not in a preview).</p>}
          {info && info.available && running.length === 0 && <p className="small">No jobs are running.{info.queued ? ` ${info.queued} waiting job${info.queued === 1 ? '' : 's'} will start next time.` : ''}</p>}
          {running.length > 0 && (
            <div className="warn-review">
              <b>{running.length} job{running.length === 1 ? ' is' : 's are'} still running:</b>
              <ul>{running.map((j) => <li key={j.id}>{jobName(j.type)}</li>)}</ul>
              <p className="small">Best to wait until {running.length === 1 ? 'it finishes' : 'they finish'} (Production jobs page). If you stop now, {running.length === 1 ? 'it starts' : 'they start'} over from the beginning next time.</p>
              <label className="check"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />Stop {running.length === 1 ? 'it' : 'them'} anyway</label>
            </div>
          )}
          {error && <p className="small bad-text" role="alert">{error}</p>}
        </Modal>
      )}

      {phase !== 'closed' && phase !== 'asking' && (
        <div className="power-screen" role="alert" aria-live="assertive">
          <div className="power-card">
            {phase === 'stopping' && <><h1><span className="spinner" /> Logging off…</h1><p>Stopping the server. This takes up to about 15 seconds.</p></>}
            {phase === 'off' && <>
              <h1>{SUITE_NAME} is off</h1>
              <p>The server has stopped and won't restart by itself. You can close this window.</p>
              <p><b>To start it again:</b> open {SUITE_NAME} from Applications (or Spotlight).</p>
              <p><b>To update:</b> in Terminal, in the {SUITE_NAME} folder, run <code>npm run update-app</code>. It gets the newest code, reinstalls, rebuilds the screens and starts the app.</p>
            </>}
            {phase === 'came-back' && <>
              <h1>It started again by itself</h1>
              <p>The server stopped, but a new copy started straight away, so something else is keeping it running. Check Settings → Logs for "Could not stop the background service".</p>
              <button type="button" onClick={() => window.location.reload()}>Back to the app</button>
            </>}
            {phase === 'still-on' && <>
              <h1>It didn't stop</h1>
              <p>The server is still running after 45 seconds. Check Settings → Logs for "Could not stop the background service", or quit it from Terminal.</p>
              <button type="button" onClick={() => window.location.reload()}>Back to the app</button>
            </>}
          </div>
        </div>
      )}
    </>
  );
}
