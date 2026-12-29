// How many pages a review note asks for, read from its words (owner, 2026-12-29). Three mandala products were sent back
// asking for 25, 35 and 20 pages, and every new version came back with the same number as before, because a note only
// reached the AI and the page count is a setting. The boxes where a note is written use this to fill in the setting,
// where the owner sees it and can change it. Plain code with no imports: the web pages use it too.

const NOUN = 'pages?|images?|pictures?|mandalas?|designs?|patterns?|mazes?|puzzles?|drawings?|sheets?|illustrations?|sprites?';
const ASK = 'at least|a minimum of|minimum of|minimum|no less than|no fewer than|supposed to be|supposed to have|should be|should have|needs? to be|needs? to have|has to be|has to have|must be|must have|needs?|wants?|make it|make them|give me|change (?:it |this |that )?to|go up to|raise (?:it |this )?to|increase (?:it |this )?to|bump (?:it |this )?(?:up )?to';
/** Said about what is there now, not what is wanted: "there are only 10 here", "it just has 6 pages". */
const NOW = /\b(?:only|just|there are|there is|there's|theres|currently|came with|came out with|it has|this has|it had|gave me|instead of|not|from)\s*$/i;

/** One clear number, a few different ones, or null when the note doesn't ask for a number of pages. */
export type NoteCount = { count: number } | { unclear: number[] } | null;

export function countAskedFor(note: string, current: number): NoteCount {
  const text = note.replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  const found = new Map<number, number>(); // where the number is in the note → the count it asks for
  const add = (at: number, value: number, before: string) => {
    if (!found.has(at) && value > 0 && !NOW.test(before)) found.set(at, value);
  };
  const scan = (re: RegExp, value: (n: number) => number) => {
    for (const m of text.matchAll(re)) {
      const at = m.index + m[0].indexOf(m.groups!.n, m.groups!.lead?.length ?? 0);
      add(at, value(Number(m.groups!.n)), text.slice(0, at));
    }
  };
  // "add 10 more pages", "15 more of these". Read first, so the same number isn't also taken as the total.
  scan(/\b(?<n>\d{1,3}) (?:more|extra|additional)\b/gi, (n) => current + n);
  // "at least 25", "supposed to be 25". Not a measurement: "at least 300 dpi", "should be 8 x 10".
  scan(new RegExp(`\\b(?<lead>(?:${ASK}) )(?:(?:at least|about|around|like|exactly) )?(?<n>\\d{1,3})\\b(?! ?(?:x|×|dpi|%|mm|cm|in (?:wide|tall|high)|inch|inches|pt|px|point|percent|times|colou?rs?|rings?|packs?|sets?|columns?|rows?|words?|lines?)|[.:]\\d)`, 'gi'), (n) => n);
  // "25 pages", "35 of these images", "75 unique mandala images".
  scan(new RegExp(`\\b(?<n>\\d{1,3}) (?:(?!and\\b|or\\b|to\\b|x\\b|dpi\\b|more\\b|extra\\b|additional\\b)[a-z'-]+ ){0,3}(?:${NOUN})\\b`, 'gi'), (n) => n);
  const asked = [...new Set(found.values())];
  return asked.length === 0 ? null : asked.length === 1 ? { count: asked[0] } : { unclear: asked };
}

/** What the note's number does to the page count: the value to use, and the line that says so. */
export function countFromNote(note: string, s: { countKey: string | null; current: Record<string, unknown>; fields: Record<string, { min?: number; max?: number }> }): { value?: number; say: string } | null {
  if (!s.countKey) return null;
  const now = Number(s.current[s.countKey]);
  const what = s.countKey;
  const asked = countAskedFor(note, now);
  if (!asked) return null;
  if ('unclear' in asked) return { say: `Your note mentions ${asked.unclear.slice(0, 3).join(' and ')}, so the number of ${what} is left at ${now}. Set the one you want here.` };
  const { min = 1, max = Infinity } = s.fields[what] ?? {};
  if (asked.count > max) return { value: max, say: `Your note asks for ${asked.count} ${what}. The most this kind can have is ${max}, so it's set to ${max}.` };
  if (asked.count < min) return { value: min, say: `Your note asks for ${asked.count} ${what}. The fewest this kind can have is ${min}, so it's set to ${min}.` };
  if (asked.count === now) return null;
  return { value: asked.count, say: `Your note asks for ${asked.count} ${what}, so it's set to ${asked.count}. It was ${now}.` };
}
