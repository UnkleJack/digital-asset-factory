// Holidays printed on dated products (owner, 2026-12-05: "more countries' holidays"). Constitution 5.2 applies:
// every date here is either CALCULATED from the rule that defines it (a fixed date, the nth weekday of a month,
// Easter, the Hebrew calendar) or copied from a PUBLISHED TABLE for the years it covers. A year a table doesn't cover
// prints nothing for that holiday, never a guess. Islamic holidays are not printed: they depend on sighting the moon,
// and the published dates are forecasts that can move by a day.
//
// Tables and where they came from (checked 2026-12-06):
//   Lunar New Year 2025-2030: timeanddate.com, travelchinaguide.com, Royal Museums Greenwich (rmg.co.uk), all agree.
//   Matariki 2022-2035 and 2049-2052: New Zealand Government release (Te Kāhui o Matariki Public Holiday Act 2022,
//     Schedule 1); 2036-2048 not yet copied in, so those years print nothing.
//   Diwali (Lakshmi Puja) 2026-2028: agreed across almanac.com, testbook.com and others; 2029-2030 sources disagree.

export interface Holiday { month0: number; day: number; name: string }
type Rule = (year: number) => Holiday[];

export interface HolidayRegion {
  id: string;
  name: string;
  group: 'National holidays' | 'Observances' | 'Religious and cultural';
  /** One line on what it covers and what it leaves out. */
  note: string;
  rule: Rule;
}

// ---------------------------------------------------------------- date helpers (all UTC, so time zones never shift a day)

const D = (year: number, month0: number, day: number) => new Date(Date.UTC(year, month0, day));
const H = (d: Date, name: string): Holiday => ({ month0: d.getUTCMonth(), day: d.getUTCDate(), name });
const fixed = (year: number, month0: number, day: number, name: string): Holiday => H(D(year, month0, day), name);
const plus = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);

/** The nth (1-based) given weekday (0 = Sunday) of a month. */
export function nthWeekday(year: number, month0: number, weekday: number, n: number): Date {
  const first = D(year, month0, 1).getUTCDay();
  return D(year, month0, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}
/** The last given weekday of a month. */
export function lastWeekday(year: number, month0: number, weekday: number): Date {
  const last = D(year, month0 + 1, 0);
  return D(year, month0, last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7));
}
/** The given weekday on or before a date. */
const weekdayOnOrBefore = (d: Date, weekday: number) => plus(d, -((d.getUTCDay() - weekday + 7) % 7));

/** Western (Gregorian) Easter Sunday: the anonymous Gregorian algorithm (Meeus/Jones/Butcher). */
export function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return D(year, month - 1, day);
}

/** Orthodox Easter: the Julian computus, moved to the Gregorian calendar (13 days, right for 1900-2099). */
export function orthodoxEaster(year: number): Date {
  const a = year % 4, b = year % 7, c = year % 19, d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31), day = ((d + e + 114) % 31) + 1;
  return plus(D(year, month - 1, day), 13);
}

// ---------------------------------------------------------------- the Hebrew calendar (for Jewish holidays)
// Rosh Hashanah from the molad of Tishrei and the four postponement rules, the standard arithmetic (as in
// Reingold & Dershowitz, "Calendrical Calculations"). Days are counted as R.D. (day 1 = 1 Jan, year 1).

const HEBREW_EPOCH_RD = -1373427;
const RD_1970 = 719163;
const rdToDate = (rd: number) => new Date((rd - RD_1970) * 86_400_000);

function hebrewElapsedDays(y: number): number {
  const months = Math.floor((235 * y - 234) / 19);
  const parts = 12084 + 13753 * months;
  const day = months * 29 + Math.floor(parts / 25920);
  return (3 * (day + 1)) % 7 < 3 ? day + 1 : day;
}
function hebrewYearDelay(y: number): number {
  const ny0 = hebrewElapsedDays(y - 1), ny1 = hebrewElapsedDays(y), ny2 = hebrewElapsedDays(y + 1);
  if (ny2 - ny1 === 356) return 2;
  if (ny1 - ny0 === 382) return 1;
  return 0;
}
/** 1 Tishrei (Rosh Hashanah) of Hebrew year y, as a Gregorian date. */
export function roshHashanah(hebrewYear: number): Date {
  return rdToDate(HEBREW_EPOCH_RD + hebrewElapsedDays(hebrewYear) + hebrewYearDelay(hebrewYear));
}

function jewishHolidays(year: number): Holiday[] {
  // The Hebrew year that starts in this Gregorian autumn is year + 3761.
  const hy = year + 3761;
  const rh = roshHashanah(hy);
  const nextRh = roshHashanah(hy + 1);
  const length = Math.round((nextRh.getTime() - rh.getTime()) / 86_400_000);
  const heshvan = length % 10 === 5 ? 30 : 29; // a "complete" year (355 or 385 days) has a 30-day Heshvan
  const hanukkah = plus(rh, 30 + heshvan + 24); // 25 Kislev
  const passover = plus(rh, -163); // 15 Nisan is always 163 days before the next 1 Tishrei
  return [
    H(passover, 'Passover begins'),
    H(plus(passover, 50), 'Shavuot'),
    H(rh, 'Rosh Hashanah'),
    H(plus(rh, 9), 'Yom Kippur'),
    H(plus(rh, 14), 'Sukkot begins'),
    H(plus(rh, 23), 'Simchat Torah'),
    H(hanukkah, 'Hanukkah begins'),
  ];
}

// ---------------------------------------------------------------- published tables

const table = (rows: Record<number, [number, number]>, name: string): Rule => (year) => (rows[year] ? [fixed(year, rows[year][0], rows[year][1], name)] : []);

const LUNAR_NEW_YEAR = table({ 2025: [0, 29], 2026: [1, 17], 2027: [1, 6], 2028: [0, 26], 2029: [1, 13], 2030: [1, 3] }, 'Lunar New Year');
const DIWALI = table({ 2026: [10, 8], 2027: [9, 29], 2028: [9, 17] }, 'Diwali');
const MATARIKI = table({
  2022: [5, 24], 2023: [6, 14], 2024: [5, 28], 2025: [5, 20], 2026: [6, 10], 2027: [5, 25], 2028: [6, 14], 2029: [6, 6], 2030: [5, 21],
  2031: [6, 11], 2032: [6, 2], 2033: [5, 24], 2034: [6, 7], 2035: [5, 29], 2049: [5, 25], 2050: [6, 15], 2051: [5, 30], 2052: [5, 21],
}, 'Matariki');

// ---------------------------------------------------------------- substitute days (UK and similar)

/** England and Wales: a fixed bank holiday on a weekend moves to the next weekday not already a holiday. */
function ukFixedWithSubstitutes(year: number): Holiday[] {
  const out: Holiday[] = [];
  const ny = D(year, 0, 1);
  out.push(H(ny, "New Year's Day"));
  if (ny.getUTCDay() === 6) out.push(H(D(year, 0, 3), "New Year's Day (substitute day)"));
  if (ny.getUTCDay() === 0) out.push(H(D(year, 0, 2), "New Year's Day (substitute day)"));
  const xmas = D(year, 11, 25);
  out.push(H(xmas, 'Christmas Day'), H(D(year, 11, 26), 'Boxing Day'));
  const dow = xmas.getUTCDay();
  if (dow === 5) out.push(H(D(year, 11, 28), 'Boxing Day (substitute day)')); // Boxing Day on Saturday
  if (dow === 6) out.push(H(D(year, 11, 27), 'Christmas Day (substitute day)'), H(D(year, 11, 28), 'Boxing Day (substitute day)'));
  if (dow === 0) out.push(H(D(year, 11, 27), 'Christmas Day (substitute day)')); // Boxing Day is the Monday itself
  return out;
}

// ---------------------------------------------------------------- the regions

export const HOLIDAY_REGIONS: HolidayRegion[] = [
  {
    id: 'us-federal', name: 'United States: federal holidays', group: 'National holidays',
    note: 'The 11 federal holidays, on their actual dates.',
    rule: (y) => [
      fixed(y, 0, 1, "New Year's Day"), H(nthWeekday(y, 0, 1, 3), 'Martin Luther King Jr. Day'), H(nthWeekday(y, 1, 1, 3), "Washington's Birthday"),
      H(lastWeekday(y, 4, 1), 'Memorial Day'), fixed(y, 5, 19, 'Juneteenth'), fixed(y, 6, 4, 'Independence Day'), H(nthWeekday(y, 8, 1, 1), 'Labor Day'),
      H(nthWeekday(y, 9, 1, 2), 'Columbus Day'), fixed(y, 10, 11, 'Veterans Day'), H(nthWeekday(y, 10, 4, 4), 'Thanksgiving'), fixed(y, 11, 25, 'Christmas Day'),
    ],
  },
  {
    id: 'us-observances', name: 'United States: observances and awareness days', group: 'Observances',
    note: "Popular days that are not days off: Valentine's, Mother's and Father's Day, Halloween, daylight saving time and more.",
    rule: (y) => [
      fixed(y, 1, 2, 'Groundhog Day'), fixed(y, 1, 14, "Valentine's Day"), H(nthWeekday(y, 2, 0, 2), 'Daylight saving time begins'), fixed(y, 2, 17, "St. Patrick's Day"),
      fixed(y, 3, 22, 'Earth Day'), H(nthWeekday(y, 4, 0, 2), "Mother's Day"), fixed(y, 5, 14, 'Flag Day'), H(nthWeekday(y, 5, 0, 3), "Father's Day"),
      H(plus(nthWeekday(y, 8, 1, 1), 6), 'Grandparents Day'), fixed(y, 9, 31, 'Halloween'), H(nthWeekday(y, 10, 0, 1), 'Daylight saving time ends'),
      H(plus(nthWeekday(y, 10, 4, 4), 1), 'Black Friday'), fixed(y, 11, 24, 'Christmas Eve'), fixed(y, 11, 31, "New Year's Eve"),
    ],
  },
  {
    id: 'uk', name: 'United Kingdom: bank holidays (England and Wales)', group: 'National holidays',
    note: 'The regular bank holidays, with substitute days. One-off holidays (a coronation, a royal funeral) are not included; Scotland and Northern Ireland have some different days.',
    rule: (y) => {
      const e = easter(y);
      return [...ukFixedWithSubstitutes(y), H(plus(e, -2), 'Good Friday'), H(plus(e, 1), 'Easter Monday'), H(nthWeekday(y, 4, 1, 1), 'Early May bank holiday'), H(lastWeekday(y, 4, 1), 'Spring bank holiday'), H(lastWeekday(y, 7, 1), 'Summer bank holiday')];
    },
  },
  {
    id: 'ireland', name: 'Ireland: public holidays', group: 'National holidays',
    note: "The ten public holidays, on their actual dates (St Brigid's Day from 2023).",
    rule: (y) => {
      const feb1 = D(y, 1, 1);
      const brigid = feb1.getUTCDay() === 5 ? feb1 : nthWeekday(y, 1, 1, 1);
      return [
        fixed(y, 0, 1, "New Year's Day"), ...(y >= 2023 ? [H(brigid, "St Brigid's Day")] : []), fixed(y, 2, 17, "St Patrick's Day"), H(plus(easter(y), 1), 'Easter Monday'),
        H(nthWeekday(y, 4, 1, 1), 'May bank holiday'), H(nthWeekday(y, 5, 1, 1), 'June bank holiday'), H(nthWeekday(y, 7, 1, 1), 'August bank holiday'),
        H(lastWeekday(y, 9, 1), 'October bank holiday'), fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, "St Stephen's Day"),
      ];
    },
  },
  {
    id: 'canada', name: 'Canada: federal statutory holidays', group: 'National holidays',
    note: 'Federal holidays. Provinces add their own (Family Day, Civic Holiday and others), which are not included.',
    rule: (y) => [
      fixed(y, 0, 1, "New Year's Day"), H(plus(easter(y), -2), 'Good Friday'), H(weekdayOnOrBefore(D(y, 4, 24), 1), 'Victoria Day'), fixed(y, 6, 1, 'Canada Day'),
      H(nthWeekday(y, 8, 1, 1), 'Labour Day'), ...(y >= 2021 ? [fixed(y, 8, 30, 'National Day for Truth and Reconciliation')] : []), H(nthWeekday(y, 9, 1, 2), 'Thanksgiving'),
      fixed(y, 10, 11, 'Remembrance Day'), fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, 'Boxing Day'),
    ],
  },
  {
    id: 'australia', name: 'Australia: national public holidays', group: 'National holidays',
    note: "Holidays kept across Australia. The monarch's birthday is shown on the second Monday of June, the date in most states (not WA or QLD); each state adds its own days.",
    rule: (y) => {
      const e = easter(y);
      return [
        fixed(y, 0, 1, "New Year's Day"), fixed(y, 0, 26, 'Australia Day'), H(plus(e, -2), 'Good Friday'), H(plus(e, 1), 'Easter Monday'), fixed(y, 3, 25, 'Anzac Day'),
        H(nthWeekday(y, 5, 1, 2), y >= 2023 ? "King's Birthday (most states)" : "Queen's Birthday (most states)"), fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, 'Boxing Day'),
      ];
    },
  },
  {
    id: 'new-zealand', name: 'New Zealand: public holidays', group: 'National holidays',
    note: 'National public holidays (regional anniversary days are not included). Matariki is printed for the years the law has set so far.',
    rule: (y) => {
      const e = easter(y);
      return [
        fixed(y, 0, 1, "New Year's Day"), fixed(y, 0, 2, "Day after New Year's Day"), fixed(y, 1, 6, 'Waitangi Day'), H(plus(e, -2), 'Good Friday'), H(plus(e, 1), 'Easter Monday'),
        fixed(y, 3, 25, 'Anzac Day'), H(nthWeekday(y, 5, 1, 1), y >= 2023 ? "King's Birthday" : "Queen's Birthday"), ...MATARIKI(y), H(nthWeekday(y, 9, 1, 4), 'Labour Day'),
        fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, 'Boxing Day'),
      ];
    },
  },
  {
    id: 'germany', name: 'Germany: national holidays', group: 'National holidays',
    note: 'The nine holidays kept in every state. States add their own (Epiphany, Corpus Christi and others).',
    rule: (y) => {
      const e = easter(y);
      return [fixed(y, 0, 1, "New Year's Day"), H(plus(e, -2), 'Good Friday'), H(plus(e, 1), 'Easter Monday'), fixed(y, 4, 1, 'Labour Day'), H(plus(e, 39), 'Ascension Day'), H(plus(e, 50), 'Whit Monday'), fixed(y, 9, 3, 'German Unity Day'), fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, 'Second Day of Christmas')];
    },
  },
  {
    id: 'france', name: 'France: public holidays', group: 'National holidays',
    note: 'The eleven national holidays (Alsace-Moselle has two more).',
    rule: (y) => {
      const e = easter(y);
      return [fixed(y, 0, 1, "New Year's Day"), H(plus(e, 1), 'Easter Monday'), fixed(y, 4, 1, 'Labour Day'), fixed(y, 4, 8, 'Victory in Europe Day'), H(plus(e, 39), 'Ascension Day'), H(plus(e, 50), 'Whit Monday'), fixed(y, 6, 14, 'Bastille Day'), fixed(y, 7, 15, 'Assumption Day'), fixed(y, 10, 1, "All Saints' Day"), fixed(y, 10, 11, 'Armistice Day'), fixed(y, 11, 25, 'Christmas Day')];
    },
  },
  {
    id: 'spain', name: 'Spain: national holidays', group: 'National holidays',
    note: 'Holidays kept nationwide. Each region adds its own and may move some.',
    rule: (y) => [fixed(y, 0, 1, "New Year's Day"), fixed(y, 0, 6, 'Epiphany'), H(plus(easter(y), -2), 'Good Friday'), fixed(y, 4, 1, 'Labour Day'), fixed(y, 7, 15, 'Assumption Day'), fixed(y, 9, 12, 'National Day of Spain'), fixed(y, 10, 1, "All Saints' Day"), fixed(y, 11, 6, 'Constitution Day'), fixed(y, 11, 8, 'Immaculate Conception'), fixed(y, 11, 25, 'Christmas Day')],
  },
  {
    id: 'italy', name: 'Italy: national holidays', group: 'National holidays',
    note: "National holidays. Each city's patron saint's day is not included.",
    rule: (y) => [fixed(y, 0, 1, "New Year's Day"), fixed(y, 0, 6, 'Epiphany'), H(plus(easter(y), 1), 'Easter Monday'), fixed(y, 3, 25, 'Liberation Day'), fixed(y, 4, 1, 'Labour Day'), fixed(y, 5, 2, 'Republic Day'), fixed(y, 7, 15, 'Ferragosto'), fixed(y, 10, 1, "All Saints' Day"), fixed(y, 11, 8, 'Immaculate Conception'), fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, "St Stephen's Day")],
  },
  {
    id: 'netherlands', name: 'Netherlands: public holidays', group: 'National holidays',
    note: "National holidays. King's Day moves to the 26th when the 27th is a Sunday.",
    rule: (y) => {
      const e = easter(y);
      const kings = D(y, 3, 27).getUTCDay() === 0 ? D(y, 3, 26) : D(y, 3, 27);
      return [fixed(y, 0, 1, "New Year's Day"), H(e, 'Easter Sunday'), H(plus(e, 1), 'Easter Monday'), H(kings, "King's Day"), fixed(y, 4, 5, 'Liberation Day'), H(plus(e, 39), 'Ascension Day'), H(plus(e, 49), 'Whit Sunday'), H(plus(e, 50), 'Whit Monday'), fixed(y, 11, 25, 'Christmas Day'), fixed(y, 11, 26, 'Second Day of Christmas')];
    },
  },
  {
    id: 'mexico', name: 'Mexico: statutory holidays', group: 'National holidays',
    note: 'The statutory rest days, on the Mondays the law moves them to.',
    rule: (y) => [
      fixed(y, 0, 1, "New Year's Day"), H(nthWeekday(y, 1, 1, 1), 'Constitution Day'), H(nthWeekday(y, 2, 1, 3), "Benito Juárez's Birthday"), fixed(y, 4, 1, 'Labour Day'),
      fixed(y, 8, 16, 'Independence Day'), ...(y >= 2024 && (y - 2024) % 6 === 0 ? [fixed(y, 9, 1, 'Transfer of Federal Executive Power')] : []), H(nthWeekday(y, 10, 1, 3), 'Revolution Day'), fixed(y, 11, 25, 'Christmas Day'),
    ],
  },
  {
    id: 'brazil', name: 'Brazil: national holidays', group: 'National holidays',
    note: "National holidays (Black Consciousness Day from 2024). Carnival and Corpus Christi are optional days off, so they're not included.",
    rule: (y) => [
      fixed(y, 0, 1, "New Year's Day"), H(plus(easter(y), -2), 'Good Friday'), fixed(y, 3, 21, 'Tiradentes Day'), fixed(y, 4, 1, 'Labour Day'), fixed(y, 8, 7, 'Independence Day'),
      fixed(y, 9, 12, 'Our Lady of Aparecida'), fixed(y, 10, 2, "All Souls' Day"), fixed(y, 10, 15, 'Proclamation of the Republic'), ...(y >= 2024 ? [fixed(y, 10, 20, 'Black Consciousness Day')] : []), fixed(y, 11, 25, 'Christmas Day'),
    ],
  },
  {
    id: 'christian', name: 'Christian (Western churches)', group: 'Religious and cultural',
    note: 'The main days of the Western church year, with Easter calculated for each year.',
    rule: (y) => {
      const e = easter(y);
      const advent1 = plus(weekdayOnOrBefore(D(y, 11, 24), 0), -21);
      return [fixed(y, 0, 6, 'Epiphany'), H(plus(e, -46), 'Ash Wednesday'), H(plus(e, -7), 'Palm Sunday'), H(plus(e, -3), 'Maundy Thursday'), H(plus(e, -2), 'Good Friday'), H(e, 'Easter Sunday'), H(plus(e, 39), 'Ascension Day'), H(plus(e, 49), 'Pentecost'), fixed(y, 10, 1, "All Saints' Day"), H(advent1, 'First Sunday of Advent'), fixed(y, 11, 24, 'Christmas Eve'), fixed(y, 11, 25, 'Christmas Day')];
    },
  },
  {
    id: 'orthodox', name: 'Orthodox Christian', group: 'Religious and cultural',
    note: 'Orthodox Christmas (7 January) and Orthodox Easter, calculated with the Julian calendar.',
    rule: (y) => {
      const e = orthodoxEaster(y);
      return [fixed(y, 0, 7, 'Orthodox Christmas'), H(plus(e, -2), 'Orthodox Good Friday'), H(e, 'Orthodox Easter')];
    },
  },
  {
    id: 'jewish', name: 'Jewish', group: 'Religious and cultural',
    note: 'Calculated from the Hebrew calendar. Each begins at sundown the evening before the date shown.',
    rule: jewishHolidays,
  },
  {
    id: 'lunar-new-year', name: 'Lunar New Year', group: 'Religious and cultural',
    note: 'From published tables, 2025 to 2030 (the Chinese date; the Korean and Vietnamese dates can differ by a day).',
    rule: LUNAR_NEW_YEAR,
  },
  {
    id: 'diwali', name: 'Diwali', group: 'Religious and cultural',
    note: 'From published tables, 2026 to 2028; later years print nothing until the published dates agree.',
    rule: DIWALI,
  },
];

export const HOLIDAY_REGION_IDS = HOLIDAY_REGIONS.map((r) => r.id) as [string, ...string[]];

/** Islamic holidays are left out on purpose; this is the reason the app gives (Constitution 5.2). */
export const ISLAMIC_NOTE = 'Islamic holidays (Ramadan, Eid al-Fitr, Eid al-Adha) are not printed: they begin with the sighting of the new moon, so published dates are forecasts that can move by a day. Add them by hand if you need them.';

/** Holidays in one month for the chosen regions: day of the month → names (a day can have several). */
export function holidaysInMonth(year: number, month0: number, regionIds: readonly string[]): Record<number, string[]> {
  const out: Record<number, string[]> = {};
  for (const id of regionIds) {
    const region = HOLIDAY_REGIONS.find((r) => r.id === id);
    if (!region) continue;
    for (const h of region.rule(year)) {
      if (h.month0 !== month0) continue;
      const list = (out[h.day] ??= []);
      if (!list.includes(h.name)) list.push(h.name);
    }
  }
  return out;
}

/** The holidays on one date, for the weekly and daily planners. */
export function holidaysOn(date: Date, regionIds: readonly string[]): string[] {
  return holidaysInMonth(date.getUTCFullYear(), date.getUTCMonth(), regionIds)[date.getUTCDate()] ?? [];
}

/**
 * The saved setting, old or new: products made before 2026-12-06 saved 'none' or 'us-federal'; now it is a list.
 * Unknown ids are dropped, so a region removed later never breaks an old product.
 */
export function normalizeRegions(v: unknown): string[] {
  if (v === undefined || v === null || v === 'none') return [];
  const list = Array.isArray(v) ? v : [v];
  return [...new Set(list.filter((x): x is string => typeof x === 'string' && HOLIDAY_REGION_IDS.includes(x)))];
}
