# Packs (was Factory floor)

**Route:** `/packing` · **Menu:** Check · **Verification:** screen captured live after approving four products (VERIFIED). Letting a pack fill up and finish itself was NOT exercised; a pack was built through **Build a pack** instead (VERIFIED).

![Packs](../images/factory-floor.png)

## 1. What this screen is
An automatic sorter. Approved products join a **pack in progress** with others that share their tags. A full one becomes a bundle product that goes to Review like anything else.

## 2. Why it exists
Packs sell for more than single items, and sorting by hand is dull work.

## 3. When to use it
Glance at it after you approve products. Use **Build a pack** on Products when you want to choose the contents yourself.

## 4. Before you begin
Only **approved** products get in, and only once any QA warnings are accepted. Nothing unapproved passes the gate. Defaults (Settings → Making → Packing): 6 packs in progress at once, pack size 8, at least 4, full packs finish themselves.

## 5. Understand the interface

**New on 2026-12-11:** Related kinds share a pack (for example a geometric pattern book can join a coloring pack, and a weekly meal plan a home organization pack). When every slot is full and products are waiting, the break (or **☕ Sort the waiting ones now**) makes room by itself: it packs the fullest pack that has reached its minimum, or, if none has, empties the smallest pack when a bigger group is waiting (turn this off in Settings → Making → Packing → Auto unjam). A waiting product now says which pack came closest and what it is missing, with a **Put in pack N** button.

**New on 2026-12-06:** Plain words: **pack in progress** (was cart), **waiting to be packed** (was backlog), **still being made** (was on the conveyor). **How packs work** explains the steps with your numbers. Buttons: **↻ Pack from best sellers**, **☕ Sort the waiting ones now**, **New pack**.
- **Status strip:** "N still being made", "N of 6 packs in progress", "N waiting to be packed", and the pack settings with a **change** link.
- **Top buttons:** **Pack from best sellers** (starts a pack around a tag your best sellers share but have never been packed under), **Sort the waiting ones now** (tries them again now; normally only when nothing is being made), **New pack** (name optional, up to 6 tag chips).
- **Each pack in progress:** slot number, origin (Conveyor, Backlog, Variety, Remix, Manual), name, tags, a fill bar "1 / 8 (needs 4 to pack)". Each product links to its page; **x** takes it out.
  - **Pack it:** finishes it now (needs at least 2 products and at least the pack minimum).
  - **Fill from library:** pulls matching approved products from the whole library.
  - **Empty:** puts its products back in the waiting list (asks first).
- **Waiting to be packed:** each product, why it is waiting, and **Put in pack N**.
- **Packed: now bundles:** finished packs, and packs that were emptied.

**Rules in numbers:** a product joins up to 3 matching packs in progress, goes into at most 4 packs, and waits 30 days before joining another pack with mostly the same tags. When nothing is being made, packs that sat too long are packed if they hold at least 4, else emptied; leftovers become a **Variety pack**.

## 6. Step-by-step
1. Approve products in Review.
2. Open Packs. Each product has joined a pack in progress (live: four products with different category tags made four, each "1 / 8").
3. When a pack is full, it finishes itself. Or press **Pack it**.
4. Review the new pack in Review.

> **Consequence:** **Pack it** starts producing the pack immediately. **Empty** is reversible only by re-sorting.

## 7. Expected results
A pack appears under **Packed: now bundles** and as a new product with a Bundle batch.

## 8. Practical example (sample)
Four sample products: Coloring Pages pack, Calendars & Planners pack, School & Study pack, Productivity pack, each waiting for more.

## 9. Common mistakes
- Waiting for an unapproved product to appear (it will not).
- Using **Empty** by reflex; it breaks up the pack.

## 10. Troubleshooting
| Symptom | Fix |
| --- | --- |
| Approved product not in a pack | It may have unaccepted warnings; Review lists such items at the top |
| Everything is waiting to be packed | Every slot is used; press **Sort the waiting ones now** |

## 11. What happens next
[Review](12-batch-approval.md) for the pack. Lesson: [Build a bundle](../D-lessons/09-build-a-bundle.md).

## 12. Completion checklist
- [ ] I know the gate (approved plus warnings accepted).
- [ ] I can find the pack a product is in.
- [ ] I know the difference between Pack it and Build a pack.

---
**Previous:** [Imports](07-imports.md) · **Next:** [Templates](09-templates.md)
