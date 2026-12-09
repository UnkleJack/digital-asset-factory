import type { ProductTypeDefinition } from './types.ts';
import { HOLIDAY_REGIONS, ISLAMIC_NOTE } from '../holidays/regions.ts';
import { CLEANING, INVENTORY_ROOMS, WORD_LISTS, CHECKLISTS } from './library.ts';

/**
 * How each product type's settings are laid out on the New product form (owner, 2026-12-05: "the options on each
 * tab belong to that type of product, the lists clearly defined, and a bit more ingredients for each one").
 *
 * - Groups: every setting of a type lands on one tab, by what it changes. Only the type's own settings appear.
 * - Hints: one plain line under each setting saying what it adds to the product.
 * - Choices: settings with a known list of ingredients get a pick-list. Some were optional and so never showed
 *   on the form at all before (cleaning rooms, inventory rooms, word-search topic).
 */
export interface OptionGroup { id: string; label: string; keys: string[] }
export interface ParamChoice {
  values: string[]; multi: boolean; allowCustom: boolean; note?: string;
  /** Words to show instead of the stored value. */
  labels?: Record<string, string>;
  /** Chips shown under these headings, in this order. */
  groupOf?: Record<string, string>;
  /** What picking nothing means (default: the usual set is used). */
  emptyText?: string;
}

const GROUP_LABELS: Record<string, string> = {
  content: "What's on the pages",
  size: 'How much',
  dates: 'Dates and times',
  style: 'Look and style',
  extras: 'Extra pages and touches',
};
const GROUP_OF: Record<string, keyof typeof GROUP_LABELS> = {
  // what's on the pages
  topic: 'content', rooms: 'content', focus: 'content', difficulty: 'content', references: 'content', layout: 'content', currencySymbol: 'content', taxLabel: 'content', challenge: 'content', showGrade: 'content', showTimes: 'content',
  // how much
  pages: 'size', puzzles: 'size', months: 'size', weeks: 'size', days: 'size', rows: 'size', rowsPerRoom: 'size', rowsPerPage: 'size', goals: 'size', blankRowsPerSection: 'size', priorities: 'size', gridSize: 'size', wordsPerPuzzle: 'size', promptsPerPage: 'size', lineRows: 'size', books: 'size', minutesMonths: 'size', reviewPages: 'size', periods: 'size',
  // dates and times
  year: 'dates', startMonth: 'dates', startDate: 'dates', weekStart: 'dates', startHour: 'dates', endHour: 'dates', hour12: 'dates', dated: 'dates', holidays: 'dates', startTime: 'dates', periodMinutes: 'dates', breakMinutes: 'dates', lunchAfter: 'dates', lunchMinutes: 'dates',
  // look and style
  detail: 'style', symmetry: 'style', motifSet: 'style', family: 'style', mode: 'style', density: 'style', invert: 'style', fit: 'style',
  // extras
  copies: 'size', models: 'content', spriteKind: 'content', style: 'style', colourLimit: 'style', sprites: 'size', pixelScale: 'style', sheetColumns: 'style',
  cover: 'extras', tipsBox: 'extras', notesPanel: 'extras', monthTabs: 'extras', solutions: 'extras',
};
const GROUP_ORDER = ['content', 'size', 'dates', 'style', 'extras'];

export const PARAM_HINTS: Record<string, string> = {
  topic: 'What the product is about. Pick one or type your own.',
  rooms: 'Which rooms get their own section.',
  focus: 'The kind of journal prompts.',
  difficulty: 'How hard the puzzles are.',
  references: 'Your imported pictures used as the pages.',
  layout: 'One running list, or a page per subject.',
  currencySymbol: 'Printed beside every amount.',
  taxLabel: 'The name printed for tax (for example VAT, GST, Tax).',
  challenge: 'Adds a reading-challenge page.',
  showGrade: 'Adds a grade column.',
  showTimes: 'Prints each period\'s start and end time.',
  pages: 'How many pages inside.',
  puzzles: 'How many puzzles.',
  months: 'How many months it covers.',
  weeks: 'How many weeks it covers.',
  days: 'How many days it covers.',
  rows: 'How many habits fit on each page.',
  rowsPerRoom: 'Lines to fill in per room.',
  rowsPerPage: 'Lines per page.',
  goals: 'How many goals get a full page.',
  blankRowsPerSection: 'Empty lines left in each section for your own items.',
  priorities: 'How many top-priority boxes each day.',
  gridSize: 'Letters across and down each puzzle.',
  wordsPerPuzzle: 'Words hidden in each puzzle.',
  promptsPerPage: 'Prompts on each page.',
  lineRows: 'Line-item rows on the invoice.',
  books: 'Numbered lines in the book list.',
  minutesMonths: 'Monthly reading-minutes pages.',
  reviewPages: 'Book review pages.',
  periods: 'Lessons in a school day.',
  year: 'The calendar year.',
  startMonth: 'The first month.',
  startDate: 'The first day (year-month-day).',
  weekStart: 'Weeks start on Sunday or Monday.',
  startHour: 'First hour on the daily schedule.',
  endHour: 'Last hour on the daily schedule.',
  hour12: '12-hour times (1 PM) instead of 24-hour (13:00).',
  dated: 'Print real dates on each page, or leave the date blank.',
  spriteKind: 'What the sprites are: creatures, spaceships, potions, robots, gems, or a mix.',
  style: '8-bit: 16 × 16 pixels, drawn from one shared retro palette. 16-bit: 32 × 32 pixels, rounder and shaded.',
  colourLimit: 'The most colours one sprite may use before QA warns (3 to 15). Leave empty for 8 in 8-bit and 15 in 16-bit. The app draws its own sprites in 3 (8-bit) or 8 (16-bit); this is the room you have when you edit.',
  sprites: 'How many different sprites in the pack (4 to 16).',
  pixelScale: 'How big each PNG is: the 16-pixel art scaled up crisply (4 gives 64 × 64 px).',
  sheetColumns: 'How many sprites across the sprite sheet.',
  holidays: 'Which holidays are printed on the dates. Pick any mix of countries, observances and faiths.',
  startTime: 'When the first lesson starts.',
  periodMinutes: 'Length of each lesson.',
  breakMinutes: 'Break between lessons.',
  lunchAfter: 'Lunch comes after this lesson.',
  lunchMinutes: 'Length of lunch.',
  detail: 'How intricate each design is.',
  symmetry: 'How many times each design repeats around its centre.',
  motifSet: 'The family of shapes used.',
  family: 'The pattern style.',
  mode: 'Coloring line art, or a filled print for the wall.',
  density: 'How busy the pattern is.',
  invert: 'Light lines on a dark background.',
  fit: 'Fill the page edge to edge, or keep the picture sharp with a margin.',
  cover: 'Adds a cover page.',
  tipsBox: 'Adds a short tips box above the first log page.',
  models: 'Your imported 3D models in this pack, in order (Imports → 3D models).',
  copies: 'How many times the whole set of pages repeats (for example 12 for a year of monthly sets).',
  notesPanel: 'Adds a notes box on each month.',
  monthTabs: 'Clickable month tabs on each page (for tablets).',
  solutions: 'Adds answer pages at the back.',
};

/** More rooms for the home inventory than the built-in default list; any room can still be typed in. */
const INVENTORY_ROOM_CHOICES = [...INVENTORY_ROOMS, 'Dining room', 'Kids room', 'Guest room', 'Laundry room', 'Attic', 'Basement', 'Outdoor / patio', 'Garden shed', 'Jewelry and valuables', 'Electronics', 'Collectibles'];

/** Holidays on dated products (owner, 2026-12-05): any mix of regions; only calculated or published dates are printed. */
const HOLIDAY_CHOICE: ParamChoice = {
  values: HOLIDAY_REGIONS.map((r) => r.id),
  multi: true,
  allowCustom: false,
  labels: Object.fromEntries(HOLIDAY_REGIONS.map((r) => [r.id, r.name])),
  groupOf: Object.fromEntries(HOLIDAY_REGIONS.map((r) => [r.id, r.group])),
  emptyText: 'None picked: no holidays are printed.',
  note: ISLAMIC_NOTE,
};

export function paramChoices(t: ProductTypeDefinition): Record<string, ParamChoice> {
  switch (t.id) {
    case 'cleaning-schedule':
      return { rooms: { values: CLEANING.map((r) => r.room), multi: true, allowCustom: false, note: 'Pick 3 or more. These rooms have ready-made tasks.' } };
    case 'home-inventory':
      return { rooms: { values: INVENTORY_ROOM_CHOICES, multi: true, allowCustom: true, note: 'Pick 2 or more, or add your own.' } };
    case 'word-search':
      return { topic: { values: Object.keys(WORD_LISTS), multi: false, allowCustom: true, note: 'A listed topic has ready-made words; your own topic needs an AI key for its words.' } };
    case 'monthly-calendar':
    case 'weekly-planner':
    case 'daily-planner':
      return { holidays: HOLIDAY_CHOICE };
    case 'todo-checklist':
      return { topic: { values: ['weekly to-do', ...Object.keys(CHECKLISTS).filter((k) => k !== 'weekly to-do')], multi: false, allowCustom: true, note: 'A listed topic has ready-made sections; your own topic needs an AI key for them.' } };
    default:
      return {};
  }
}

/** Every setting of the type, grouped onto tabs in a fixed order. Settings with choices are included even when optional. */
export function optionGroups(t: ProductTypeDefinition, keys: string[]): OptionGroup[] {
  const all = [...new Set([...keys, ...Object.keys(paramChoices(t))])];
  const by = new Map<string, string[]>();
  for (const k of all) {
    const g = GROUP_OF[k] ?? 'content';
    by.set(g, [...(by.get(g) ?? []), k]);
  }
  return GROUP_ORDER.filter((g) => by.has(g)).map((g) => ({ id: g, label: GROUP_LABELS[g], keys: by.get(g)! }));
}
