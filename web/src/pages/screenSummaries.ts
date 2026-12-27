/**
 * "In short" for each screen's ? Instructions pop-up (owner, 2026-12-05: "the descriptions can be condensed").
 * Three or four lines on what the screen is for and the main thing to do there. The full guide chapter is still
 * one click below. Keyed by mission id (src/engine/arcade/missions.ts). Only describes what exists (Art. 5.2).
 */
export const SCREEN_SUMMARIES: Record<string, string[]> = {
  dashboard: [
    'The start screen: a short list of what needs you right now. Each line has one button that takes you there.',
    'Below it: what is being made, a few numbers, and the jobs that stopped lately.',
    'New product starts something from scratch. The menu on the left goes everywhere: Make, Check, Sell, and Backstage folded at the bottom.',
  ],
  calendar: [
    'Production plans make products by themselves each day, while the app is running.',
    'New production plan: pick the days, the time, how many, and which product types. "What would it make?" shows the next run\'s picks first.',
    'The line at the top says whether the scheduler is on, when it last checked, and if the computer was asleep.',
    '"Due for a new edition" lists dated products (calendars, planners) close to their end date.',
  ],
  digest: [
    'Every few days the app looks up what is selling and checks the competitor shops you list.',
    'It emails you the findings and two vetted product ideas.',
    'It is a tab on Ideas. It needs search keys and Gmail set up in Settings, Integrations.',
  ],
  research: [
    'A list of product ideas, each with its evidence, a score out of 100 and a verdict: Worth making, Weak idea, Needs more evidence or Blocked.',
    'Open an idea to see why it scored that way, or Make preview to see a free sample.',
    'Produce now turns an idea into a real product.',
  ],
  library: [
    'Every product you have made, and where each one is up to.',
    'New product makes one; open any product to see its pages, files and listings.',
    'Gallery shows your latest approved work; List shows everything, with filters.',
  ],
  imports: [
    'Drop in pictures or text you made in other tools.',
    'Tag them as they come in, so like things stay together.',
    'Pictures can become coloring-page products; text you like guides the AI\'s style.',
  ],
  'factory-floor': [
    'Turns approved products into bundles (packs) of similar items, to sell together.',
    'Each approved product joins a pack in progress that shares its tags. A full pack becomes one bundle product and goes to Review.',
    'Products that fit no pack are "waiting to be packed" and are tried again when nothing is being made.',
  ],
  templates: [
    'The building blocks every product reuses: product types, design systems, audiences and themes.',
    'Design systems set colours, fonts and spacing. Duplicate a built-in one to make your own.',
  ],
  jobs: [
    'Every background step the factory runs, one row per product.',
    'Failed steps retry by themselves; Retry runs one again now.',
  ],
  qa: [
    'The automatic checks run on every version.',
    'A red (hard) failure blocks approval. A yellow warning needs your OK in Review.',
  ],
  batches: [
    'Where you approve or reject finished products. Nothing leaves the app without an approval here.',
    'One list, no batches to open. Pick a product, look at its pages, then Approve, Send back or Reject. Hold, Set aside and Start over are under More.',
    'You can draw a box on a page to show exactly what is wrong.',
  ],
  rework: [
    'Everything that stopped or that you turned down. Each card says what happened, why, and what to do about it.',
    'The first button on a card is the one that fixes it. Once a new version is being made, the item moves to Being remade by itself.',
    '"Let it go" takes something off the list without fixing it. Nothing is deleted.',
  ],
  'ai-notes': [
    'Every note you write in review is kept here.',
    'After every 10 notes the AI writes down the repeat problems, and every AI prompt reads them.',
    'Pin a lesson to keep it; edit or delete ones you disagree with.',
  ],
  listings: [
    'The listing text (title, description, tags, price) for each product and marketplace.',
    'Each draft is checked against that marketplace\'s rules; fix anything flagged.',
  ],
  publishing: [
    'The Posting tab of Listings & posting: export a package, post directly (Gumroad), or tell the app about a listing you posted by hand.',
    'Everything needs an approval first, and the Publishing lock must be off.',
    'Download saves the export package and tells you its name.',
  ],
  analytics: [
    'What sold, what you kept, and how production is going, by source. Sources are never added together.',
    'Recommendations at the top: Accept starts the work where it can, Dismiss hides one for good, and both go into Notes for the AI.',
  ],
  settings: [
    'General holds the look, your shop, new-product defaults and the master switches.',
    'AI providers and Integrations hold your keys. Backups keeps one backup up to date.',
  ],
  'arcade-link': [
    'Opens HAPPY DAFFY, the game-style way into the same factory.',
    'Everything you do there shows up here too.',
  ],
};
