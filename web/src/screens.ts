import { ARCADE_GAME_NAME } from '../../src/core/brand.ts';

/*
 * Every back-office screen, once (owner, 2026-12-26: "easier to navigate, more clearly understood what I am doing on
 * each page"). The left menu, the page titles, the "You're here to / What happens next" boxes and the links between
 * screens are all built from this list, so a screen can't be called two different things. Data only, no React, so the
 * docs check (src/engine/catalog/docDrift.ts) can read it too. Keep `to` and `label` first on each line for that.
 */

export type ScreenGroup = 'top' | 'make' | 'check' | 'sell' | 'backstage';

export interface Screen {
  to: string;
  label: string;
  group: ScreenGroup;
  icon: string;
  /** The name before December 2026, shown small beside the title. Empty when the name never changed. */
  was: string;
  /** "You're here to…": what you do on this page. */
  doing: string;
  /** "What happens next": where the work goes when you're done here. */
  next: string;
  /** Older addresses that open this same page. */
  also?: string[];
}

export const SCREENS: Screen[] = [
  { to: '/', label: 'To do', group: 'top', icon: '✓', was: 'Dashboard',
    doing: 'See what needs you today, most urgent first.',
    next: 'Each line takes you straight to that work. The numbers update by themselves.' },

  { to: '/library', label: 'Products', group: 'make', icon: '▦', was: 'Product library',
    doing: 'Find any product and see where it is.',
    next: 'Open one to see its pages, files and listings.' },
  { to: '/research', label: 'Ideas', group: 'make', icon: '⌕', was: 'Research & opportunities, plus Research digest', also: ['/digest'],
    doing: 'Find out what is worth making, with the evidence for it.',
    next: 'Produce now turns an idea into a product. It is made, checked, then lands in Review.' },
  { to: '/calendar', label: 'Schedule', group: 'make', icon: '⏲', was: 'Production calendar',
    doing: 'Let the factory make products by itself on the days you pick.',
    next: 'Each run\'s products are checked, then wait for you in Review.' },
  { to: '/imports', label: 'Imports', group: 'make', icon: '⇩', was: '',
    doing: 'Bring in pictures, text and 3D files you made somewhere else.',
    next: 'Pictures can become coloring products. Text you like steers the AI\'s writing style.' },
  { to: '/templates', label: 'Looks & templates', group: 'make', icon: '✎', was: 'Templates',
    doing: 'Change the looks every product reuses: design styles, audiences and themes.',
    next: 'New products use what you set here. Products already made don\'t change.' },

  { to: '/batches', label: 'Review', group: 'check', icon: '⚔', was: 'Batch approval',
    doing: 'Decide on each finished product: approve it, send it back with a note, or reject it.',
    next: 'Approved goes to Packs and Listings. Sent back is remade and returns here. Rejected goes to Fix.' },
  { to: '/rework', label: 'Fix', group: 'check', icon: '↺', was: 'Rework',
    doing: 'Deal with anything the machine stopped or you turned down. Each card says what happened, why, and what to do.',
    next: 'When a fixed version is approved in Review, its card clears by itself.' },
  { to: '/packing', label: 'Packs', group: 'check', icon: '⛭', was: 'Factory floor',
    doing: 'Watch approved products get grouped into bundles to sell together.',
    next: 'A full pack becomes one bundle product and goes to Review.' },

  { to: '/listings', label: 'Listings & posting', group: 'sell', icon: '☰', was: 'Marketplace listings, plus Publishing status', also: ['/publishing', '/live'],
    doing: 'Check each shop\'s title, price and tags, export or post, and see what is up where.',
    next: 'Nothing is posted until it is approved and Publishing is unlocked.' },
  { to: '/analytics', label: 'Sales', group: 'sell', icon: '◔', was: 'Analytics',
    doing: 'See what sold, where, and what you kept after fees.',
    next: 'Accept a suggestion and the factory starts that work where it can.' },

  { to: '/jobs', label: 'Jobs log', group: 'backstage', icon: '⚙', was: 'Production jobs',
    doing: 'Look under the hood when something is stuck.',
    next: 'Failed steps retry by themselves. Retry runs one again now.' },
  { to: '/qa', label: 'What the checks mean', group: 'backstage', icon: '⚖', was: 'QA results',
    doing: 'Look up what each automatic check looks for and how to fix it.',
    next: 'Failures show in plain words on Review and Fix, so this page is a reference.' },
  { to: '/ai-notes', label: 'Notes for the AI', group: 'backstage', icon: '✍', was: '',
    doing: 'See every review note you wrote and what the AI learned from them.',
    next: 'Every AI prompt reads the lessons kept here.' },
  { to: '/catalog', label: 'Catalog & checks', group: 'backstage', icon: '☷', was: '',
    doing: 'See every product type, and how well the docs and tests match the code.',
    next: 'Nothing here changes your products.' },
  { to: '/missions', label: 'Missions', group: 'backstage', icon: '★', was: '',
    doing: 'Learn each screen, one mission at a time.',
    next: 'Done marks are shared with the arcade.' },
  { to: '/settings', label: 'Settings', group: 'backstage', icon: '⚒', was: 'Settings & integrations',
    doing: 'Set your keys, look, shop details and the master switches.',
    next: 'Changes apply to new work right away. Keys stay on this computer and are never shown again.' },
  { to: '/arcade', label: `${ARCADE_GAME_NAME} arcade`, group: 'backstage', icon: '◉', was: '',
    doing: 'Use the same factory as a game.',
    next: 'Everything you do there shows up here too.' },
];

export const GROUP_TITLES: Record<Exclude<ScreenGroup, 'top'>, string> = { make: 'Make', check: 'Check', sell: 'Sell', backstage: 'Backstage' };

/** The screen an address belongs to, by its main address or an older one. */
export function screenFor(path: string): Screen | undefined {
  const hit = (s: Screen, exact: boolean) => [s.to, ...(s.also ?? [])].some((p) => path === p || (!exact && p !== '/' && path.startsWith(`${p}/`)));
  return SCREENS.find((s) => hit(s, true)) ?? SCREENS.find((s) => hit(s, false));
}
