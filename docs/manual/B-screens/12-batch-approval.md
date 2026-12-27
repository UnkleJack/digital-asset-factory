# Review (was Batch approval)

**Route:** `/batches` (old `/batches/:id` links open that batch here) · **Menu:** Check · **Verification:** rebuilt 2026-12-27. The list, approve, the yellow-flag tick, hold and release, and rejecting with a tip were clicked through in a browser on sample data (VERIFIED). Send back with an empty note is covered by tests. Drawing boxes and the AI reason check with a real key: NOT VERIFIED.

![Review](../images/batches.png)

## 1. What this screen is
Where you look at finished products and decide. **Nothing is exported or posted without an approval recorded here**, for that exact version and that shop's listing.

## 2. Why it exists
The Constitution's first standing rule: a person approves before anything is published.

## 3. When to use it
Daily. Everything finished, checked and waiting for you is in one list.

## 4. Before you begin
Have finished products. Read [What to check before you approve](../../guide/CHECKING_PRODUCTS.md).

## 5. Understand the interface

**The list (left).** Every product waiting, newest first, with a tag: **Checks passed**, **N things to look at**, **On hold**, or **Back as v2** when you have seen an earlier version. Click one to open it on the right. After a decision the next one opens. Batches still exist behind the scenes; when more than one has something waiting, a menu above the list shows just that batch.

**The product (right)**
- **Why you're seeing this again,** on a remake: what happened to the version before, with your note.
- The pages and the shop picture.
- **Things to look at first,** if a check raised a yellow flag.
- **Sell it on:** one card per shop with title, price, tags, what you keep after fees, and **Edit**. Tick the shops you are approving for. A listing that breaks a shop's rules can't be ticked.
- **More about this product** (folded): who wrote it, estimated AI cost, files, version history.

![A product open in Review](../images/batch-review.png)

**The buttons**

| Button | What it does | Consequence |
| --- | --- | --- |
| **Approve** | Records your yes for this version and the ticked shops | Joins a pack. Gumroad posts only if you turned that on. Greyed out until a shop is ticked and yellow flags are accepted; hover for the reason |
| **Send back with a note** | "What should change?" The note goes to the next version | A new version comes back to Review. **An empty note means a fresh try** with new random artwork |
| **Reject** | Turns the version down for good | It can never be posted. The product goes to [Fix](13-rework.md) |
| **More… → Hold for research** | Parks it with a note | Not a decision; nothing changes and nothing is learned. **Take off hold** ends it |
| **More… → Set aside** | Takes it off the list without deciding | Not a rejection; **Put back** undoes it |
| **More… → Start over** | Rejects with no reason needed, shows why each version failed, then offers a fresh start | Counts as a rejection; the AI does not learn from it |

Until 2026-12-27, **Send back with a note** was two buttons: Return for revision and Regenerate.

**A tip from the AI.** If your note is vague you get a tip and two buttons: go back and edit, or send it anyway. It never blocks you. With no working AI there is no tip and the note goes straight through.

**Draw a box on a page** (in Send back and Reject): drag up to 6 boxes on the page previews. A box says *which part* is wrong, so the words need only say *what*.

**Yellow flags.** Each one says what the check saw and what you can do. **Help me with this** asks the AI (a suggestion only; needs a key). Fix it, or tick **These are fine** (optional note). Approve unlocks once the box is ticked.

![Yellow flags on a product](../images/batch-review-warnings.png)

## 6. Step-by-step: review one item
1. Click the product in the list.
2. Look through the pages, and download the PDF to read it.
3. Read anything under **Things to look at first**.
4. Tick the shops you intend to use.
5. Press **Approve**, **Send back with a note** or **Reject**.

> **Consequences.** An approval is cancelled by any later edit. A rejection is permanent for that version. Notes you write are kept in [Notes for the AI](14-notes-for-the-ai.md) and shape future prompts, so be specific.

## 7. Expected results
- Approving takes the product off the list and opens the next one.
- Sending back makes a new version. It shows under **Being remade** on Fix, then returns here tagged **Back as v2**.
- A product stopped by a check never reaches this list. It is on Fix with the reason.

## 8. Practical example (sample)
A note that works: "The page 3 mandala is too fine to color: the outer ring lines are under a millimetre apart." One that gets a tip: "bad".

## 9. Common mistakes
- Approving without opening the PDF.
- Approving for a shop you will not use.
- Editing after approving.

## 10. Troubleshooting
| Symptom | Fix |
| --- | --- |
| Approve greyed out | Hover over it: no shop ticked, or a yellow flag not accepted |
| "There's a newer version of this product…" | Look at the newest one |
| "It's still being made…" | Wait for it to finish |
| The AI keeps giving tips on your reason | Send it anyway. A tip never blocks you |
| A product you expected isn't here | It was stopped by a check. Look on [Fix](13-rework.md) |

## 11. What happens next
Approved products go to [Packs](08-factory-floor.md) and [Listings & posting](16-publishing-status.md); rejected ones to [Fix](13-rework.md).

## 12. Completion checklist
- [ ] I opened the PDF before approving.
- [ ] I know hold is not a decision.
- [ ] I know an empty Send back means a fresh try.

---
**Previous:** [What the checks mean](11-qa-results.md) · **Next:** [Fix](13-rework.md) · **Lesson:** [Review and approve a batch](../D-lessons/11-review-and-approve-a-batch.md)
