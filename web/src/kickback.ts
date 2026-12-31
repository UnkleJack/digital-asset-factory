import { QA_CHECKS, checkHelp } from './explain.ts';

/*
 * What happened, why, and what to do (owner, 2026-12-26: "a better explained note to what's going on when things get
 * kicked back"). The server sends the facts it recorded (src/engine/approval/rework.ts): the checks that failed and
 * their messages, the job that gave up and its error, your decision and your note. This file only puts those facts in
 * plain words. When it doesn't know a message it says so and shows the message; it never makes up a reason
 * (Constitution 5.2). No React in here, so the tests can read every sentence.
 */

/** The buttons a card can offer. The Fix page knows what each one does. */
export type Fix = 'retry' | 'redo' | 'fresh' | 'words' | 'design' | 'listing' | 'repackage' | 'startfresh' | 'ai' | 'rendering';

export interface Problem { check: string; severity: 'hard' | 'warning'; message: string }

/** The part of a Fix item this file reads. */
export interface KickbackFacts {
  status: string;
  reason: string;
  startedOver?: boolean;
  notes?: string;
  error?: string | null;
  problems?: Problem[];
  job?: { type: string; attempts: number; maxAttempts: number; error: string | null } | null;
}

export interface Kickback {
  tone: 'check' | 'stopped' | 'you';
  /** The tag on the card. */
  label: string;
  what: string;
  /** One line per reason. */
  why: string[];
  todo: string[];
  /** The button to press first, then the other ones worth offering. */
  primary: Fix;
  others: Fix[];
  /** Exactly what the app recorded, for "Show the technical detail". */
  technical: string[];
}

/** What a production step does, as the end of "stopped while …" and for "Making now". */
const STEPS: Record<string, string> = {
  generate_content: 'writing the words',
  generate_artwork: 'drawing the artwork',
  render: 'turning it into pages',
  qa: 'checking it',
  package: 'packing the files',
  prepare_listings: 'writing the shop listings',
  run_production_plan: 'starting a scheduled run',
  refresh_recommendations: 'working out suggestions from your sales',
  research_digest: 'putting the research digest together',
  structure_idea: 'reading a saved idea',
  recheck_listings: 'checking the listings again',
  build_from_picture: 'drawing a new picture from one of yours',
};
export const stepName = (jobType: string): string => STEPS[jobType] ?? jobType.replace(/_/g, ' ');

/** The tag for each reason an item is on the Fix page. */
export const REASON_LABEL: Record<string, string> = {
  failed: 'Couldn\'t finish making it', qa_failed: 'Stopped by a check', rejected: 'You rejected it',
  revision_requested: 'You sent it back', regenerate_requested: 'You asked for a fresh try',
};
export const reasonLabel = (i: { reason: string; startedOver?: boolean }): string => (i.startedOver ? 'You started it over' : REASON_LABEL[i.reason] ?? i.reason.replace(/_/g, ' '));

const SHOPS: Record<string, string> = { etsy: 'Etsy', gumroad: 'Gumroad', generic: 'web shop' };
const shop = (id: string) => SHOPS[id] ?? id;
const things = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const after = (s: string, mark: string) => s.slice(s.indexOf(mark) + mark.length).trim();

export interface Explained { name: string; why: string; todo: string; fix: Fix }

/** " on page 3" from the page list a layout check adds to its message, when it has one. */
const onPages = (message: string) => { const m = message.match(/ on (pages? [\d, ]+(?: and more)?)$/); return m ? `, on ${m[1]}` : ''; };

type Rule = (message: string, shopName: string) => Omit<Explained, 'name'>;
const REMAKE = 'Remake it.';
const RULES: Record<string, Rule> = {
  files_exist: (m) => ({ why: `${/^\d+/.test(m) ? things(parseInt(m, 10), 'file') : 'Some files'} went missing from this computer, or changed since the factory made ${parseInt(m, 10) === 1 ? 'it' : 'them'}.`, todo: 'Remake it to make fresh copies.', fix: 'fresh' }),
  pdf_valid: (m) => {
    const got = m.match(/^PDF opens; (\d+) pages \(expected (\d+)\); (\d+) pages with wrong size/);
    const pages = m.match(/^PDF opens; (\d+) pages \(expected (\d+)\)/);
    const why = got && got[1] === got[2] ? `${things(Number(got[3]), 'page')} came out the wrong size for the paper you picked.`
      : pages ? `The PDF has ${things(Number(pages[1]), 'page')} and it should have ${pages[2]}.`
      : m.startsWith('PDF could not be opened') ? 'The factory made a PDF, but it won\'t open.'
      : 'The factory didn\'t end up with a PDF to sell.';
    return { why, todo: 'Remake it. If it keeps failing, look at Settings → Making → Rendering.', fix: 'fresh' };
  },
  pdf_links: () => ({ why: 'Some month tabs in the PDF don\'t jump to their page.', todo: REMAKE, fix: 'fresh' }),
  render_diagnostics: () => ({ why: 'Chrome didn\'t report back after drawing the pages, so the layout checks couldn\'t run.', todo: 'Remake it. If it happens again, make sure Chrome is found in Settings → Making → Rendering.', fix: 'fresh' }),
  layout_overflow: (m) => ({ why: `${/^\d+/.test(m) ? things(parseInt(m, 10), 'bit') : 'Some'} of text ${parseInt(m, 10) === 1 ? 'is cut off or spills out of its box' : 'are cut off or spill out of their boxes'}${onPages(m)}.`, todo: 'Shorten the words, put fewer items on a page, or pick bigger paper.', fix: 'design' }),
  layout_margins: (m) => ({ why: `${/^\d+/.test(m) ? things(parseInt(m, 10), 'thing sits', 'things sit') : 'Something sits'} past the safe print edge${onPages(m)}, so a home printer could cut ${parseInt(m, 10) === 1 ? 'it' : 'them'} off.`, todo: 'Pick a design with wider margins, or bigger paper.', fix: 'design' }),
  fonts: (m) => ({ why: `A font didn't load${m.startsWith('Font problems:') ? ` (${after(m, 'Font problems:')})` : ''}, so the PDF could print differently on other computers.`, todo: 'Pick a design that uses the built-in fonts, or change the font in Looks & templates.', fix: 'design' }),
  render_errors: () => ({ why: 'While it was being drawn, a page tried to reach the internet or hit an error.', todo: 'Remake it. If it happens again it\'s a bug in the app, so copy the technical detail and pass it on.', fix: 'fresh' }),
  content_present: () => ({ why: 'The product has no words or items in it.', todo: 'Remake it. If the AI should have written it, check Settings → AI.', fix: 'fresh' }),
  placeholder_content: (m) => ({ why: `Leftover filler text is in the pages${m.includes('found:') ? `: "${after(m, 'found:')}"` : ''}.`, todo: 'Edit the words, or remake it.', fix: 'words' }),
  policy_terms: (m) => ({ why: `It uses a word on your blocked list (brands and characters)${m.includes('terms:') ? `: ${after(m, 'terms:')}` : ''}.`, todo: 'Edit that word out, or remake it. The list is in Settings → Quality & rules.', fix: 'words' }),
  duplicate_exact: (m) => ({ why: `It's exactly the same as ${m.match(/".*"/)?.[0] ?? 'a product you already have'}.`, todo: 'Remake it with a note on what should be different, or let it go.', fix: 'redo' }),
  near_duplicate: (m) => {
    const pct = m.match(/(\d+)%/)?.[1];
    return { why: `${pct ? `Its words are ${pct}% the same as` : 'It\'s nearly the same as'} ${m.match(/"[^"]*"/)?.[0] ?? 'a product you already have'}, with the same design, paper and settings.`, todo: 'Remake it with a note on what should be different, change its look, or let it go.', fix: 'redo' };
  },
  file_formats: (m) => ({ why: `One of the files won't open properly: ${m}.`, todo: REMAKE, fix: 'fresh' }),
  provenance: () => ({ why: 'The record of what made the words and pictures is missing, so the app can\'t tell if it needs the "made with AI" label.', todo: REMAKE, fix: 'fresh' }),
  artwork_unique: (m) => ({ why: `The same picture shows up more than once${m.includes('once:') ? `: ${after(m, 'once:')}` : ''}.`, todo: 'Remake it to draw new pages.', fix: 'fresh' }),
  image_quality: (m) => ({ why: `A picture may not print well. ${m}.`, todo: 'Look at it. Remake it if it bothers you.', fix: 'fresh' }),
  bundle_complete: (m) => ({ why: `Some products in this pack aren't ready${m.includes('ready:') ? `: ${after(m, 'ready:')}` : ''}.`, todo: 'Fix those products first, then remake this pack.', fix: 'fresh' }),
  license_present: () => ({ why: 'The license file isn\'t in the download.', todo: 'Press Repackage to put it in.', fix: 'repackage' }),
  license_current: () => ({ why: 'The license inside it is older than the one in Settings.', todo: 'Press Repackage. The product itself doesn\'t change.', fix: 'repackage' }),
  package_zip: (m) => ({ why: m.startsWith('ZIP is missing:') ? `The download is missing ${after(m, 'missing:')}.` : 'The ZIP a buyer would download is missing or won\'t open.', todo: 'Press Repackage to build it again.', fix: 'repackage' }),
  listings_present: () => ({ why: 'No shop listing was written for it.', todo: 'Press Repackage. That builds the files again and writes the listings.', fix: 'repackage' }),
  listing_rules: (m, s) => ({ why: listingProblem(m, s), fix: 'listing', todo: [
    /\b(title|description|tags|price) — /.test(m) ? `Edit the ${s} listing. The checks run again when you save.` : '',
    /\bimages — /.test(m) ? 'For the pictures, press Re-check invalid listings on the Listing text page. It draws the missing ones from the product\'s own pages.' : '',
    /\bfiles — .*over/.test(m) ? 'For the file size, remake it with fewer pages or pictures.' : '',
  ].filter(Boolean).join(' ') || `Open the ${s} listing to see it.` }),
  listing_policy: (m, s) => ({ why: `The ${s} listing uses a word on your blocked list${m.includes('terms ') ? `: ${after(m, 'terms ')}` : ''}.`, todo: `Edit the ${s} listing. The checks run again when you save.`, fix: 'listing' }),
  listing_placeholder: (_m, s) => ({ why: `The ${s} listing has leftover filler text in it.`, todo: `Edit the ${s} listing. The checks run again when you save.`, fix: 'listing' }),
  spelling: (m) => ({ why: `The spell check doesn't know ${things(m.includes(':') ? after(m, ':').split(',').length : 1, 'word')}${m.includes(':') ? `: ${after(m, ':')}` : ''}.`, todo: 'Fix it, or leave it if it\'s meant to be that way.', fix: 'words' }),
  listing_spelling: (m, s) => ({ why: `The spell check doesn't know some words in the ${s} listing${m.includes('misspellings ') ? `: ${after(m, 'misspellings ')}` : ''}.`, todo: 'Fix it, or leave it if it\'s meant to be that way.', fix: 'listing' }),
};

/** "etsy: title — must be 1-140 characters (now 152)" → "The Etsy title is 12 characters too long (152 of 140)." */
export function listingProblem(message: string, shopName: string): string {
  const parts = message.replace(/^[a-z]+: /, '').split('; ').map((p) => {
    const [field, ...rest] = p.split(' — ');
    return fieldProblem(field, rest.join(' — '), shopName);
  });
  return parts.join(' ');
}
export function fieldProblem(field: string, message: string, shopName: string): string {
  const size = message.match(/must be ([\d,]+)-([\d,]+) characters \(now ([\d,]+)\)/);
  if (size) {
    const [min, max, now] = size.slice(1).map((x) => Number(x.replace(/,/g, '')));
    if (now > max) return `The ${shopName} ${field} is ${things(now - max, 'character')} too long (${now} of ${max}).`;
    return `The ${shopName} ${field} is too short (${now}, and it needs at least ${min}).`;
  }
  const count = message.match(/needs (\d+)-(\d+) (\w+) \(now (\d+)\)/);
  if (count) return `The ${shopName} listing has ${count[4]} ${count[3]}, and ${shopName === 'web shop' ? 'it' : shopName} takes ${count[1]} to ${count[2]}.`;
  if (field === 'price') return `The ${shopName} price ${message}.`;
  return `${shopName} ${field}: ${message}.`;
}

/** One failed check in plain words. A check this file has no sentence for keeps its own message. */
export function explainCheck(p: Problem): Explained {
  const [code, shopId] = p.check.split(':');
  const help = checkHelp(code);
  const rule = RULES[code];
  if (rule) return { name: help?.name ?? code, ...rule(p.message.replace(/\.$/, ''), shop(shopId ?? '')) };
  // The product type's own checks (a word missing from a puzzle, a maze with no way out). Their messages say what is off.
  return { name: help?.name ?? QA_CHECKS.content_consistency.name, why: `Something in it doesn't add up: ${p.message.replace(/\.$/, '')}.`, todo: help?.fix ?? REMAKE, fix: 'fresh' };
}

const NAMES: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', nvidia: 'NVIDIA', groq: 'Groq', gemini: 'Google Gemini', openrouter: 'OpenRouter', huggingface: 'Hugging Face', cloudflare: 'Cloudflare', pollinations: 'Pollinations', replicate: 'Replicate', fal: 'Fal.ai', comfyui: 'ComfyUI' };
/** "nvidia: HTTP 429 …" → NVIDIA. */
const aiName = (error: string) => Object.entries(NAMES).find(([id]) => new RegExp(`(^|[\\s(])${id}: `, 'i').test(error))?.[1];

/**
 * The advice the server already wrote per AI ("What to do: …", providers.ts whatToDo). It was written for a job that
 * is still waiting, so "nothing to do, it's tried again" is turned into "it should be back": this product has stopped.
 */
function savedAdvice(error: string): string | null {
  if (!error.includes('What to do: ')) return null;
  return after(error, 'What to do: ')
    .replace(/Nothing to do: it's (?:tried|used) again ([^.]*)\./g, (_m, when: string) => (when === 'later' ? 'It may be back by now.' : `It should be back ${when}.`))
    .replace(/ ?It tries again by itself[^.]*\./, '')
    .trim();
}

/** Why making a product stopped, from the error the job ended with. */
export function explainStop(rawError: string, attempts = 0): { why: string; todo: string; fix: Fix; others: Fix[] } {
  const e = rawError.replace(/^(generate_content|generate_artwork|render|qa|package|prepare_listings): /, '');
  const ai = aiName(e);
  const who = ai ? `The AI service (${ai})` : 'The AI service';
  const advice = savedAdvice(e);
  const tail = advice ? `${advice} Then press Try again.` : null;
  const none = e.match(/None of the (\d+) providers could answer/);
  if (none) return { why: `None of your ${none[1]} AI services could answer.`, todo: tail ?? 'Check them in Settings → AI, then press Try again.', fix: 'retry', others: ['ai'] };
  if (/not found at|Chrome or Microsoft Edge/i.test(e) && /chrome/i.test(e)) return { why: 'The factory can\'t find Chrome, and Chrome draws every page.', todo: 'Install Chrome, or tell the app where it is in Settings → Making → Rendering. Then press Try again.', fix: 'retry', others: ['rendering'] };
  const lostPdf = e.match(/The PDF of (".*") is missing/);
  if (lostPdf) return { why: `One product in this pack, ${lostPdf[1]}, has lost its PDF, so the pack's PDF can't be built.`, todo: `Remake ${lostPdf[1]} first, then remake this pack.`, fix: 'fresh', others: [] };
  if (/Content must (be generated|exist)|Cannot package a version without/.test(e)) return { why: 'An earlier step didn\'t finish, so this one couldn\'t start.', todo: 'Remake it from the start.', fix: 'fresh', others: [] };
  if (/no longer in the library|has no imported images|has no models/.test(e)) return { why: 'A picture or 3D file it was made from isn\'t in Imports any more.', todo: 'Bring the file in again in Imports and make the product from there.', fix: 'redo', others: [] };
  if (/invalid structured output|Structured output failed|non-JSON|valid JSON|cut off at the max_tokens|no message content|Could not parse the model output/i.test(e)) return { why: `The AI's answer came back in a shape the factory can't use${attempts > 1 ? `, ${attempts} times` : ''}.`, todo: tail ?? 'Press Try again. If it keeps happening, pick another AI for this job in Settings → AI.', fix: 'retry', others: ['ai'] };
  if (/No .*API key is configured|need(s)? an (AI|image) provider|No text provider answered|no AI text provider/i.test(e)) return { why: 'No AI service is set up for this step.', todo: 'Add a key in Settings → AI, or turn on Pause AI to use the built-in library. Then press Try again.', fix: 'retry', others: ['ai'] };
  if (/key (was )?rejected|key was refused|HTTP 401|HTTP 403/i.test(e)) return { why: `${who} turned down your key.`, todo: tail ?? 'Check or replace the key in Settings → AI, then press Try again.', fix: 'retry', others: ['ai'] };
  if (/declined this request|content_policy|safety/i.test(e)) return { why: `${ai ?? 'The AI'} refused to make this.`, todo: 'Remake it with a note that changes the topic, or change the Brief for the AI on the product.', fix: 'redo', others: [] };
  if (/budget|spending limit|out of credits?|insufficient (balance|funds)|quota|billing|HTTP 402/i.test(e)) return { why: 'It hit a spending limit: the one you set in Settings, or the AI account ran out of credit.', todo: tail ?? 'Raise the limit in Settings, add credit on that AI\'s website, or wait for the next period. Then press Try again.', fix: 'retry', others: ['ai'] };
  if (/rate.?limit|too many requests|HTTP 429|\b429\b|today's limit|daily (free )?(cap|limit|allowance)|resting/i.test(e)) return { why: `${who} kept saying it was too busy.${attempts > 1 ? ` The factory tried ${attempts} times, then stopped.` : ''}`, todo: tail ?? 'Press Try again later, or pick another AI for this job in Settings → AI.', fix: 'retry', others: ['ai'] };
  if (/timed out|Could not reach|HTTP 5\d\d|API error 5\d\d|time limit ran out/i.test(e)) return { why: ai || /API/.test(e) ? `${who} didn't answer in time, or couldn't be reached.` : 'It took too long and was stopped.', todo: tail ?? 'Press Try again. If it keeps happening, check your internet connection.', fix: 'retry', others: ai ? ['ai'] : [] };
  if (/Interrupted/.test(e)) return { why: 'The app was closed or restarted in the middle of this, more than once.', todo: 'Press Try again and leave the app running.', fix: 'retry', others: [] };
  if (tail) return { why: `${who} couldn't do it.`, todo: tail, fix: 'retry', others: ['ai'] };
  return { why: 'The app hit a problem it has no plain explanation for yet. The exact message is under "Show the technical detail".', todo: 'Press Try again once. If it stops at the same place, remake it, or copy the technical detail and pass it on: it\'s probably a bug.', fix: 'retry', others: ['fresh'] };
}

const uniq = <T>(xs: T[]) => [...new Set(xs)];

export function explain(i: KickbackFacts): Kickback {
  const problems = i.problems ?? [];
  const technical = uniq([i.job?.error && !i.error?.includes(i.job.error) ? i.job.error : null, i.error, ...problems.map((p) => `${p.check} (${p.severity === 'hard' ? 'failed' : 'warning'}): ${p.message}`)].filter((x): x is string => !!x));

  if (i.reason === 'failed') {
    const type = i.job?.type ?? i.error?.match(/^([a-z_]+): /)?.[1] ?? '';
    const s = explainStop(i.job?.error ?? i.error ?? '', i.job?.attempts);
    return { tone: 'stopped', label: REASON_LABEL.failed, what: type ? `The factory stopped while ${stepName(type)}.` : 'The factory stopped before it was finished.', why: [s.why], todo: [s.todo],
      // Try again needs the job that failed; without one the only way on is a new version.
      primary: s.fix === 'retry' && !i.job ? 'fresh' : s.fix, others: uniq<Fix>([...s.others, 'fresh', 'redo', 'design']).filter((f) => f !== (s.fix === 'retry' && !i.job ? 'fresh' : s.fix)), technical };
  }

  if (i.reason === 'qa_failed') {
    const hard = problems.filter((p) => p.severity === 'hard');
    const said = hard.map(explainCheck);
    const names = uniq(said.map((s) => s.name));
    if (!said.length) return { tone: 'check', label: REASON_LABEL.qa_failed, what: 'The factory finished making it, then an automatic check stopped it before it reached you.', why: ['The details of that check aren\'t on record any more.'], todo: ['Remake it. The checks run again on the new version.'], primary: 'fresh', others: ['redo', 'words', 'design'], technical };
    // The product's own problems come first: fixing the listing doesn't help if the pages have to be made again.
    const order: Fix[] = ['redo', 'design', 'words', 'fresh', 'repackage', 'listing'];
    const fixes = uniq(said.map((s) => s.fix)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return { tone: 'check', label: names.length === 1 ? `Stopped by a check: ${names[0]}` : `Stopped by ${names.length} checks`,
      what: `The factory finished making it, then ${names.length === 1 ? 'an automatic check' : `${names.length} automatic checks`} stopped it before it reached you.`,
      why: uniq(said.map((s) => s.why)), todo: uniq(said.map((s) => s.todo)), primary: fixes[0], others: uniq<Fix>([...fixes.slice(1), 'redo', 'fresh', 'words', 'design']).filter((f) => f !== fixes[0]), technical };
  }

  const note = i.notes?.trim();
  if (i.startedOver) return { tone: 'you', label: 'You started it over', what: 'You pressed Start over in Review. Nothing new has been made yet.', why: [note ? `Your note (only for you, the AI never sees it): "${note}"` : 'You didn\'t have to give a reason, so there isn\'t one.'], todo: ['Press Start fresh to see why it kept failing and make a new one, with a new look or paper if you like. Or let it go.'], primary: 'startfresh', others: ['words', 'design'], technical };
  const why = [note ? `Your note: "${note}"` : 'You didn\'t leave a note.'];
  if (i.reason === 'rejected') return { tone: 'you', label: REASON_LABEL.rejected, what: 'You turned this version down in Review.', why, todo: ['Nothing happens until you pick. Remake it using your note, change it by hand, or let it go.'], primary: 'redo', others: ['fresh', 'words', 'design'], technical };
  return { tone: 'you', label: reasonLabel(i), what: i.reason === 'regenerate_requested' ? 'You asked for a fresh try in Review.' : 'You sent this version back in Review.', why, todo: ['A new version should have been made and there isn\'t one. Remake it, change it by hand, or let it go.'], primary: 'redo', others: ['fresh', 'words', 'design'], technical };
}

/** Everything on the Fix page about one product. */
export interface ProductGroup<T> {
  productId: string;
  /** The version the card is about: the product's newest one when it is on the list, else the newest that is. */
  main: T;
  earlier: T[];
  /** `you`: waiting for you. `remaking`: a newer version is being made or already waits in Review. */
  where: 'you' | 'remaking';
}

export function groupByProduct<T extends { productId: string; versionNo: number; current: boolean }>(items: T[]): ProductGroup<T>[] {
  const by = new Map<string, T[]>();
  for (const i of items) by.set(i.productId, [...(by.get(i.productId) ?? []), i]);
  return [...by].map(([productId, list]) => {
    const newest = [...list].sort((a, b) => b.versionNo - a.versionNo);
    return { productId, main: newest[0], earlier: newest.slice(1), where: newest[0].current ? 'you' : 'remaking' };
  });
}

/** Where a product on the "Being remade" strip really is right now. */
export function remakeState(latest: { versionNo: number; status: string; setAside: boolean } | null): { text: string; ready: boolean } {
  if (!latest) return { text: 'The product has no current version.', ready: false };
  const v = `v${latest.versionNo}`;
  if (latest.setAside) return { text: `${v} is made, and you set it aside.`, ready: false };
  if (latest.status === 'in_progress') return { text: `${v} is being made right now. It comes to Review by itself.`, ready: false };
  if (latest.status === 'ready') return { text: `${v} is made and waiting for you in Review.`, ready: true };
  if (latest.status === 'approved') return { text: `${v} is approved.`, ready: false };
  return { text: `${v} was made after this one, and you marked it done.`, ready: false };
}
