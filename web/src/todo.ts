/*
 * The lines on the To do page (owner, 2026-12-26), worked out from the counts in src/engine/approval/reviewList.ts.
 * No React in here, so the tests can read them.
 */
export interface Todo {
  review: { waiting: number; withWarnings: number; onHold: number };
  earlierWarnings: number;
  fix: { needsYou: number; remaking: number; stoppedByCheck: number; couldntFinish: number; rejected: number };
  packs: { filling: number; full: number; size: number; autoBuild: boolean; notInOne: number };
  listings: { approvedNotPosted: number; locked: boolean };
  ideas: { open: number; needType: number };
}
export interface Line { n: number; text: string; sub: string; go: string; to: string }

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "One was stopped by a check, 2 you rejected." Only the parts that aren't zero. */
const list = (parts: [number, string, string][]) => parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ');

/** Everything waiting for you, most urgent first. Zero means the line isn't there. */
export function todoLines(t: Todo, needsReconciliation: number): Line[] {
  const { review: r, fix: f, packs: p, listings: l } = t;
  const lines: Line[] = [
    { n: needsReconciliation, text: `${count(needsReconciliation, 'listing')} may or may not have gone up`, sub: 'We sent it to the shop but never heard back. Look at your shop, then tell the app what you see. It won\'t try again by itself.', go: 'Go to Posting', to: '/publishing' },
    { n: r.waiting, text: `${count(r.waiting, 'product is', 'products are')} waiting for your OK`,
      sub: [r.withWarnings ? `${count(r.withWarnings, 'has', 'have')} something to look at first.` : 'Every automatic check passed.', r.onHold ? `${count(r.onHold, 'is', 'are')} on hold because you wanted to find something out.` : ''].filter(Boolean).join(' '), go: 'Go to Review', to: '/batches' },
    { n: f.needsYou, text: `${count(f.needsYou, 'product')} came back and ${f.needsYou === 1 ? 'needs' : 'need'} you`,
      sub: `${list([[f.stoppedByCheck, 'was stopped by a check', 'were stopped by a check'], [f.couldntFinish, 'couldn\'t be finished', 'couldn\'t be finished'], [f.rejected, 'you turned down', 'you turned down']])}. Each card says why and what to do.`, go: 'Go to Fix', to: '/rework' },
    { n: t.earlierWarnings, text: `${count(t.earlierWarnings, 'approved product')} ${t.earlierWarnings === 1 ? 'has' : 'have'} something you never looked at`, sub: 'You approved it before the app asked about warnings. It can\'t be packed or posted until you tick "These are fine" in Review.', go: 'Go to Review', to: '/batches' },
    { n: t.ideas.needType, text: `${count(t.ideas.needType, 'saved idea needs', 'saved ideas need')} you to pick a product type`, sub: 'The AI couldn\'t tell what kind of product it should be. Pick one and it gets made.', go: 'Go to Ideas', to: '/research' },
    { n: p.autoBuild ? 0 : p.full, text: `${count(p.full, 'pack is', 'packs are')} full and waiting for you to finish ${p.full === 1 ? 'it' : 'them'}`, sub: 'You turned off "finish full packs by itself", so press Pack it on each one.', go: 'Go to Packs', to: '/packing' },
    { n: l.approvedNotPosted, text: `${count(l.approvedNotPosted, 'listing is', 'listings are')} approved but not posted`, sub: l.locked ? 'Publishing is locked, so nothing can be exported or posted until you unlock it.' : 'Export or post them, or record the ones you already put up yourself.', go: 'Go to Posting', to: '/publishing' },
  ];
  return lines.filter((x) => x.n > 0);
}

/** Things moving along by themselves: nothing to do, but worth knowing. */
export function quietLines(t: Todo): Line[] {
  const { fix: f, packs: p } = t;
  const lines: Line[] = [
    { n: f.remaking, text: `${count(f.remaking, 'product is', 'products are')} being remade`, sub: 'A newer version is being made, or is already waiting in Review.', go: 'See it', to: '/rework' },
    { n: p.filling, text: `${count(p.filling, 'pack is', 'packs are')} filling up`, sub: `A pack holds ${p.size}. A full one becomes a bundle and comes to Review.${p.notInOne ? ` ${count(p.notInOne, 'product')} ${p.notInOne === 1 ? 'isn\'t' : 'aren\'t'} in a pack yet.` : ''}`, go: 'Go to Packs', to: '/packing' },
    { n: t.ideas.open, text: `${count(t.ideas.open, 'idea')} you haven't made yet`, sub: 'Pick one when you want something new to make.', go: 'Go to Ideas', to: '/research' },
  ];
  return lines.filter((x) => x.n > 0);
}
