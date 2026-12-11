import { useEffect, useRef, useState } from 'react';
import { api, errorText, useApi } from '../api.ts';
import { ARCADE_GAME_NAME } from '../../../src/core/brand.ts';
import { ARCADE_THEMES, TEXT_SIZES, currentAppearance, saveAppearance, type Appearance } from '../appearance.ts';

// The arcade's own OPTIONS panel. The TEST credits number used to live in the back office under Settings,
// Arcade (owner, 2026-12-05: "remove the arcade tabs out of Settings"), so it sits here now, where it is used.

export function OptionsPopup({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const settings = useApi<any>('/settings');
  const credits = useApi<any>('/arcade/credits');
  const [n, setN] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [look, setLook] = useState(currentAppearance);
  const changeLook = async (patch: Partial<Appearance>) => {
    setErr(null);
    try {
      setLook(await saveAppearance(patch));
      setSaved('LOOK SAVED');
    } catch (e) {
      setErr(errorText(e));
    }
  };
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  useEffect(() => { if (settings.data) setN(String(settings.data.settings.arcade.testCredits)); }, [settings.data]);
  const parsed = Number(n);
  const valid = n.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 && parsed <= 99;
  const save = async (value: number) => {
    setErr(null);
    setSaved(null);
    try {
      await api('/settings/arcade', { method: 'PATCH', body: { testCredits: value } });
      setSaved(`TEST CREDITS SET TO ${value}`);
      settings.reload();
      credits.reload();
      onChanged();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const c = credits.data;
  return (
    <dialog
      ref={ref}
      className="mission-popup"
      aria-labelledby="options-popup-title"
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key.startsWith('Arrow') || e.key === 'Escape' || 'wasdWASD'.includes(e.key)) e.stopPropagation();
      }}
    >
      <div className="popup-head">
        <h3 id="options-popup-title" className="zone-title">{ARCADE_GAME_NAME} OPTIONS</h3>
        <button type="button" className="arc-btn small" autoFocus onClick={() => ref.current?.close()}>CLOSE</button>
      </div>
      <div className="popup-body">
        <h4 className="zone-title small">LOOK</h4>
        <div className="row-actions">
          <label className="arc-form"><span>THEME</span>
            <select value={look.arcadeTheme} onChange={(e) => void changeLook({ arcadeTheme: e.target.value as Appearance['arcadeTheme'] })}>
              {ARCADE_THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}: {t.hint}</option>)}
            </select>
          </label>
          <label className="arc-form"><span>TEXT SIZE</span>
            <select value={look.arcadeText} onChange={(e) => void changeLook({ arcadeText: e.target.value as Appearance['arcadeText'] })}>
              {TEXT_SIZES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </label>
        </div>
        <h4 className="zone-title small">TEST CREDITS</h4>
        <p className="crt-text">The credit meter shows this test number (marked TEST) until it can read how many AI calls your providers have left today. At 0, ENTER WORLD is locked, so set it to 0 to try the zero-credit lock and above 0 to play again. Allowed: 0 to 99.</p>
        {c ? <p className="fine">THE METER NOW SHOWS {c.value} {c.live ? `FROM LIVE PROVIDER HEADROOM, SO THIS TEST NUMBER IS NOT IN USE RIGHT NOW.` : '(TEST NUMBER).'}</p> : null}
        <div className="row-actions">
          <label className="arc-form">
            <span>TEST CREDITS</span>
            <input type="number" min={0} max={99} step={1} value={n} onChange={(e) => setN(e.target.value)} style={{ width: 90 }} />
          </label>
          <button type="button" className="arc-btn small" disabled={!valid} onClick={() => void save(parsed)}>SAVE</button>
          <button type="button" className="arc-btn small" onClick={() => void save(0)}>SET TO 0 (LOCK)</button>
          <button type="button" className="arc-btn small" onClick={() => void save(3)}>RESET TO 3</button>
        </div>
        {!valid && n !== '' ? <p className="crt-error" role="alert">USE A WHOLE NUMBER FROM 0 TO 99.</p> : null}
        {err ? <p className="crt-error" role="alert">{err}</p> : null}
        {saved ? <p className="fine" role="status">{saved}</p> : null}
      </div>
    </dialog>
  );
}
