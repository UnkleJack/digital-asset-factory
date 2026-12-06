// Holidays (owner, 2026-12-05: "more countries' holidays"): every date is calculated or from a published table, and
// checked here against known real dates. Old products that saved 'us-federal' or 'none' still load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { easter, orthodoxEaster, roshHashanah, holidaysInMonth, holidaysOn, normalizeRegions, HOLIDAY_REGIONS } from '../src/engine/holidays/regions.ts';
import { productType } from '../src/engine/producttypes/registry.ts';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const on = (y: number, m: number, d: number, regions: string[]) => holidaysOn(new Date(Date.UTC(y, m - 1, d)), regions);

test('Easter, Western and Orthodox, on the real dates', () => {
  assert.deepEqual([2024, 2025, 2026, 2027].map((y) => iso(easter(y))), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28']);
  assert.deepEqual([2024, 2025, 2026, 2027].map((y) => iso(orthodoxEaster(y))), ['2024-05-05', '2025-04-20', '2026-04-12', '2027-05-02']);
});

test('the Hebrew calendar: Rosh Hashanah, Yom Kippur, Passover, Shavuot and Hanukkah on the real dates', () => {
  assert.deepEqual([5785, 5786, 5787, 5788].map((y) => iso(roshHashanah(y))), ['2024-10-03', '2025-09-23', '2026-09-12', '2027-10-02']);
  assert.deepEqual(on(2026, 9, 21, ['jewish']), ['Yom Kippur']);
  assert.deepEqual(on(2026, 4, 2, ['jewish']), ['Passover begins']);
  assert.deepEqual(on(2025, 4, 13, ['jewish']), ['Passover begins']);
  assert.deepEqual(on(2026, 5, 22, ['jewish']), ['Shavuot']);
  assert.deepEqual(on(2025, 12, 15, ['jewish']), ['Hanukkah begins']);
  assert.deepEqual(on(2026, 12, 5, ['jewish']), ['Hanukkah begins']);
});

test('national rules: US, UK substitute days, Canada, Ireland, Netherlands, New Zealand', () => {
  assert.deepEqual(on(2026, 11, 26, ['us-federal']), ['Thanksgiving']);
  assert.deepEqual(on(2026, 1, 19, ['us-federal']), ['Martin Luther King Jr. Day']);
  // 2027: Christmas on a Saturday, so Monday 27 and Tuesday 28 are the substitute days.
  assert.deepEqual(on(2027, 12, 27, ['uk']), ['Christmas Day (substitute day)']);
  assert.deepEqual(on(2027, 12, 28, ['uk']), ['Boxing Day (substitute day)']);
  // 2022: Christmas on a Sunday: Boxing Day is the Monday, the Christmas substitute is the Tuesday.
  assert.deepEqual(on(2022, 12, 27, ['uk']), ['Christmas Day (substitute day)']);
  assert.deepEqual(on(2026, 5, 4, ['uk']), ['Early May bank holiday']);
  assert.deepEqual(on(2026, 5, 25, ['uk']), ['Spring bank holiday']);
  assert.deepEqual(on(2026, 5, 18, ['canada']), ['Victoria Day'], 'the Monday before 25 May, even when the 25th is a Monday');
  assert.deepEqual(on(2026, 2, 2, ['ireland']), ["St Brigid's Day"], '1 February 2026 is a Sunday: the first Monday');
  assert.deepEqual(on(2025, 4, 26, ['netherlands']), ["King's Day"], '27 April 2025 is a Sunday');
  assert.deepEqual(on(2026, 7, 10, ['new-zealand']), ['Matariki']);
  assert.deepEqual(holidaysInMonth(2040, 6, ['new-zealand'])[0] ?? [], [], 'a Matariki year not in the published list prints nothing');
});

test('observances, church year and tables', () => {
  assert.deepEqual(on(2026, 5, 10, ['us-observances']), ["Mother's Day"]);
  assert.deepEqual(on(2026, 11, 29, ['christian']), ['First Sunday of Advent']);
  assert.deepEqual(on(2026, 2, 18, ['christian']), ['Ash Wednesday']);
  assert.deepEqual(on(2026, 2, 17, ['lunar-new-year']), ['Lunar New Year']);
  assert.deepEqual(on(2026, 11, 8, ['diwali']), ['Diwali']);
  assert.equal(Object.keys(holidaysInMonth(2031, 9, ['diwali'])).length, 0, 'Diwali after 2028 is not printed: sources disagree');
});

test('several regions on one day are all named once; Islamic holidays are not guessed', () => {
  assert.deepEqual(on(2026, 12, 25, ['us-federal', 'uk', 'christian']), ['Christmas Day']);
  assert.deepEqual(on(2026, 4, 5, ['christian', 'netherlands']), ['Easter Sunday']);
  assert.ok(!HOLIDAY_REGIONS.some((r) => /islam|eid|ramadan/i.test(r.id + r.name)));
});

test('old saved settings still load: "us-federal" and "none" become the new list', () => {
  assert.deepEqual(normalizeRegions('us-federal'), ['us-federal']);
  assert.deepEqual(normalizeRegions('none'), []);
  assert.deepEqual(normalizeRegions(['uk', 'uk', 'nowhere']), ['uk']);
  const cal = productType('monthly-calendar');
  assert.deepEqual((cal.paramsSchema.parse({ year: 2027, holidays: 'us-federal' }) as { holidays: string[] }).holidays, ['us-federal']);
  assert.deepEqual((cal.paramsSchema.parse({ year: 2027 }) as { holidays: string[] }).holidays, []);
  for (const id of ['weekly-planner', 'daily-planner']) assert.ok('holidays' in (productType(id).paramsSchema.parse({ startDate: '2027-01-01' }) as object), `${id} has the holidays setting`);
});
