import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useApi } from './api.ts';
import { SUITE_NAME } from '../../src/core/brand.ts';
import { LogOffButton } from './logOff.tsx';
import { GROUP_TITLES, SCREENS, screenFor, type Screen, type ScreenGroup } from './screens.ts';

/**
 * The left menu (owner, 2026-12-26: "so it's easier to navigate"). Names always show, grouped the way the work moves:
 * Make, Check, Sell. The screens you rarely need are folded under Backstage. A number means something is waiting for you
 * there, and nothing else gets one. The list itself is screens.ts.
 */

/** Numbers from /api/dashboard, by screen address. Only things you have to act on. */
const COUNT: Record<string, (c: any) => number> = {
  '/': (c) => c.needsReconciliation + c.awaitingReview + c.rework,
  '/batches': (c) => c.awaitingReview,
  '/rework': (c) => c.rework,
  '/listings': (c) => c.needsReconciliation,
};

const inGroup = (g: ScreenGroup) => SCREENS.filter((s) => s.group === g);
const FOLD_KEY = 'nav:backstage';

export function Nav() {
  const { pathname } = useLocation();
  const { data } = useApi<any>('/dashboard', { poll: 10000 });
  // A product's own page belongs to Products, so the menu keeps showing where you are.
  const here = pathname.startsWith('/products/') ? '/library' : screenFor(pathname)?.to;
  const hereBackstage = inGroup('backstage').some((s) => s.to === here);
  const [backstage, setBackstage] = useState(() => localStorage.getItem(FOLD_KEY) === 'open');
  // Narrow windows show a Menu button instead of the column; picking a page closes it again.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const showBackstage = backstage || hereBackstage;
  const fold = () => { const v = !showBackstage; setBackstage(v); localStorage.setItem(FOLD_KEY, v ? 'open' : 'closed'); };

  const link = (s: Screen) => {
    const n = data ? COUNT[s.to]?.(data.counts) : 0;
    return (
      <NavLink key={s.to} to={s.to} end={s.to === '/'} className={() => (s.to === here ? 'active' : '')} aria-current={s.to === here ? 'page' : undefined} title={s.doing}>
        <span className="ico" aria-hidden="true">{s.icon}</span>
        <span className="lbl">{s.label}</span>
        {n ? <span className="count" title={`${n} waiting for you`}>{n}</span> : null}
      </NavLink>
    );
  };
  const others = inGroup('backstage');
  return (
    <>
      <div className="menu-bar">
        <button type="button" aria-expanded={open} aria-controls="main-menu" onClick={() => setOpen(!open)}>{open ? '✕ Close menu' : '☰ Menu'}</button>
        <b>{screenFor(pathname)?.label ?? (here === '/library' ? 'Products' : SUITE_NAME)}</b>
      </div>
      <nav id="main-menu" className={`sidebar nav${open ? ' open' : ''}`} aria-label="Main">
        <div className="brand"><span className="brand-name">{SUITE_NAME}</span></div>
        <Link className="btn primary nav-new" to="/library?new=1">+ New product</Link>
        {inGroup('top').map(link)}
        {(['make', 'check', 'sell'] as const).map((g) => (
          <div key={g} className="nav-group">
            <div className="nav-section">{GROUP_TITLES[g]}</div>
            {inGroup(g).map(link)}
          </div>
        ))}
        <div className="nav-group">
          <button type="button" className="nav-section nav-fold" aria-expanded={showBackstage} disabled={hereBackstage} onClick={fold} title={hereBackstage ? 'You are on one of these screens, so the list stays open' : 'The screens you rarely need'}>
            {GROUP_TITLES.backstage} {showBackstage ? '▾' : `▸ (${others.length} more)`}
          </button>
          {showBackstage && others.map(link)}
        </div>
        {/* Bottom of the left menu (owner, 2026-12-13). */}
        <div className="nav-bottom"><LogOffButton /></div>
      </nav>
    </>
  );
}
