# Catalog & checks

**Route:** `/catalog` (`/catalog?tab=report` opens the report) · **Menu:** Backstage · **Verification:** both tabs checked in a throwaway copy with one sample product on 2026-12-21 (VERIFIED live). Not yet opened on the Mac.

## 1. What this screen is
Two tabs. **Product catalog** lists every product you have made on this computer and every product type the factory can make, with all of each type's settings. **Verification report** shows the last recorded test run, every place the docs disagree with the code, and what this computer has actually done: which types it has made, which AIs have answered, which marketplaces have had a listing, when it last backed up.

## 2. Why it exists
The code and the docs moved at different speeds (owner, 2026-12-21). This screen works everything out from the code and the database when it opens, so it can't fall behind.

## 3. When to use it
- Before you trust a doc: check the report for disagreements about it.
- Before you rely on a provider, a marketplace or a product type: check whether this computer has ever used it.
- When you want every setting of a type in one table.

## 4. Before you begin
Nothing. The test results appear once someone has run `npm run verify` and committed the result; until then the Tests card says "Not recorded yet".

## 5. Understand the interface
- **Find a product or type** (catalog tab): filters both lists as you type.
- **Products you have made:** newest first. Each line has the type, category, date made, version, listings and the status and QA pills. The title opens the product page. **Load more** shows 50 more.
- **Product types:** every built-in type, then your own. The line shows this computer's price (with the built-in one beside it when they differ) and how many you've made. **Details** shows the description, the pack rule, the Etsy AI-disclosure rule and the settings table (setting, default, allowed values, what it does). "From the date" means the default follows the day you make it.
- **Tests** (report tab): passed, failed and skipped counts, where and when they ran, and whether the code has changed since.
- **Docs against the code:** a table of checks (how many statements each looked at, how many disagree), then the disagreements. Ones in Constitution Articles 1 to 6 come first under **Yours to decide**.
- **Product types, AI providers, Marketplaces, Backups and tests:** one row each with **Done here**, **Partly** or **Not yet** and the detail behind it.

## 6. Step-by-step
1. Open **Catalog & checks** from the Backstage group.
2. Type part of a name in **Find a product or type**.
3. Press **Details** on a type to see its settings.
4. Switch to **Verification report** and read **Yours to decide** first.

## 7. Expected results
Nothing changes when you use this screen. It only reads.

## 8. Practical example (sample)
In a fresh copy with one word search made, the catalog shows that one product, the Word search type shows "made here: 1", and the report shows Word search puzzles as **Done here** ("made 1, passed QA 1, approved 0, exported or published 0") while every other type is **Not yet**.

## 9. Common mistakes
- Reading **Not yet** as "broken". It only means this computer hasn't done it.
- Reading a disagreement as "the doc is wrong". Sometimes the code is the one to change.

## 10. Troubleshooting
- **Tests say "the code has changed since that run":** run `npm run verify` on a branch and commit the three files it writes.
- **A disagreement you know is fine** (a dated history line): add `<!-- drift-ok -->` to the end of that line in the doc.

## 11. What happens next
Fix what the report lists, in the doc or in the code, through a pull request as usual. The files `docs/PRODUCT_CATALOG.md` and `docs/VERIFICATION_REPORT.md` are rewritten by `npm run reports`.

## 12. Completion checklist
- [ ] I can find a type's settings in the catalog.
- [ ] I know where the disagreements that only I can fix are listed.
- [ ] I know **Not yet** means "never done on this computer", not "broken".

---
**Previous:** [Missions](19-missions.md) · **Next:** [Arcade chapters](arcade/01-hub-characters-and-worlds.md)
