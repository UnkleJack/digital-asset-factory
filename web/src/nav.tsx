import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { useApi } from './api.ts';
import { ARCADE_GAME_NAME, SUITE_NAME } from '../../src/core/brand.ts';
import { LogOffButton } from './logOff.tsx';

/**
 * One list of every back-office screen, in five groups (owner, 2026-12-05: "a panel of buttons instead of the
 * options on the left, like old video-game opening screens"). The Dashboard shows it as a start screen of big
 * buttons; every other page gets a slim icon menu built from the same list, so the two can never disagree.
 */

export interface NavItem {
  to: string;
  label: string;
  icon: string;
  hint: string;
  /** Which /api/dashboard number to show as a badge. */
  count?: (d: any) => number | undefined;
}

export interface NavGroup {
  id: string;
  title: string;
  blurb: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'make',
    title: 'Make',
    blurb: 'Ideas in, products out',
    items: [
      { to: '/library', label: 'Product library', icon: '▦', hint: 'Every product; make a new one here' },
      { to: '/research', label: 'Research & opportunities', icon: '⌕', hint: 'Product ideas and the evidence for them', count: (d) => d?.counts?.openOpportunities },
      { to: '/calendar', label: 'Production calendar', icon: '⏲', hint: 'Make products by themselves each day' },
      { to: '/imports', label: 'Imports', icon: '⇩', hint: 'Pictures and text from other tools' },
      { to: '/templates', label: 'Templates', icon: '✎', hint: 'Design systems, audiences and themes' },
      { to: '/jobs', label: 'Production jobs', icon: '⚙', hint: 'The steps running right now', count: (d) => d?.jobs?.running?.length },
    ],
  },
  {
    id: 'review',
    title: 'Review',
    blurb: 'Check it before it ships',
    items: [
      { to: '/batches', label: 'Batch approval', icon: '⚔', hint: 'Approve or reject what was made (daily)', count: (d) => d?.counts?.awaitingReview },
      { to: '/rework', label: 'Rework', icon: '↺', hint: 'Everything rejected or failed, to fix', count: (d) => d?.counts?.rework },
      { to: '/qa', label: 'QA results', icon: '⚖', hint: 'The automatic checks on every product', count: (d) => d?.counts?.qaFailed },
      { to: '/packing', label: 'Factory floor', icon: '⛭', hint: 'Approved products sorted into packs', count: (d) => d?.counts?.packingBacklog },
    ],
  },
  {
    id: 'sell',
    title: 'Sell',
    blurb: 'Listings, posting and sales',
    items: [
      { to: '/listings', label: 'Marketplace listings', icon: '☰', hint: 'Titles, prices and tags per marketplace' },
      { to: '/publishing', label: 'Publishing status', icon: '⇪', hint: 'Export packages or post to Gumroad', count: (d) => d?.counts?.needsReconciliation },
      { to: '/analytics', label: 'Analytics', icon: '◔', hint: 'Sales, charts and suggestions' },
    ],
  },
  {
    id: 'learn',
    title: 'Learn',
    blurb: 'Get better at it',
    items: [
      { to: '/missions', label: 'Missions', icon: '★', hint: 'Learn every screen, one mission at a time' },
      { to: '/digest', label: 'Research digest', icon: '✉', hint: 'Market research emailed every few days' },
      { to: '/ai-notes', label: 'Notes for the AI', icon: '✍', hint: 'Your review notes and what the AI learned' },
      { to: '/catalog', label: 'Catalog & checks', icon: '☷', hint: 'Every product type and product, and how the docs and tests match the code' },
      { to: '/arcade', label: `${ARCADE_GAME_NAME} arcade`, icon: '◉', hint: 'The same factory, as a game' },
    ],
  },
  {
    id: 'settings',
    title: 'Settings',
    blurb: 'Keys, look and switches',
    items: [
      { to: '/settings', label: 'Settings & integrations', icon: '⚒', hint: 'AI keys, marketplaces, backups and the look' },
    ],
  },
];

const HOME: NavItem = { to: '/', label: 'Dashboard', icon: '⌂', hint: 'The start screen of big buttons, and the factory status' };

/** The slim menu: icons only, with a hover label; "Show names" widens it. Used on every back-office page. */
export function Nav() {
  const { data } = useApi<any>('/dashboard', { poll: 10000 });
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && localStorage.getItem('nav:wide') === 'true');
  useEffect(() => localStorage.setItem('nav:wide', String(wide)), [wide]);
  const link = (it: NavItem) => {
    const n = it.count?.(data);
    return (
      <NavLink key={it.to} to={it.to} end={it.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')} title={`${it.label}: ${it.hint}`}>
        <span className="ico" aria-hidden="true">{it.icon}</span>
        {wide ? <span className="lbl">{it.label}</span> : <span className="sr-only">{it.label}</span>}
        {n ? <span className="count">{n}</span> : null}
      </NavLink>
    );
  };
  return (
    <nav className={`sidebar nav ${wide ? '' : 'collapsed'}`} aria-label="Main">
      <div className="brand">
        {wide ? <span className="brand-name">{SUITE_NAME}</span> : null}
        <button type="button" className="collapse-toggle" onClick={() => setWide(!wide)} aria-label={wide ? 'Hide menu names' : 'Show menu names'} title={wide ? 'Hide menu names' : 'Show menu names'}>
          {wide ? '◀' : '▶'}
        </button>
      </div>
      {link(HOME)}
      {NAV_GROUPS.map((g) => (
        <div key={g.id} className="nav-group">
          <div className="nav-section">{wide ? g.title : ''}</div>
          {g.items.map(link)}
        </div>
      ))}
      {/* Bottom of the left menu (owner, 2026-12-13). */}
      <div className="nav-bottom"><LogOffButton wide={wide} /></div>
    </nav>
  );
}

/** The start screen: every screen as a big button, grouped, with its live count. Shown at the top of Home. */
export function StartPanel({ data }: { data: any }) {
  const ai = data?.providers?.text;
  return (
    <section className="start-panel" aria-label="Start">
      <div className="start-title">
        <h2>{SUITE_NAME}</h2>
        <span className="start-ai" title={ai?.mode === 'ai' ? `${ai.provider} · ${ai.model}` : undefined}>
          {ai ? (ai.mode === 'ai' ? `AI: ${ai.model ?? ai.provider}` : 'AI not configured') : ' '}
        </span>
      </div>
      <div className="start-groups">
        {NAV_GROUPS.map((g) => (
          <div key={g.id} className={`start-group sg-${g.id}`}>
            <div className="start-group-head"><b>{g.title}</b><span>{g.blurb}</span></div>
            <div className="start-buttons">
              {g.items.map((it) => {
                const n = it.count?.(data);
                return (
                  <Link key={it.to} to={it.to} className="start-btn" title={it.hint}>
                    <span className="sb-ico" aria-hidden="true">{it.icon}</span>
                    <span className="sb-text"><span className="sb-label">{it.label}</span><span className="sb-hint">{it.hint}</span></span>
                    {n ? <span className="count">{n}</span> : null}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
