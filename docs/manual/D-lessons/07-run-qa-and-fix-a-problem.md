# Lesson 7: Run QA and correct a problem

**Verification:** the failure, the block and the fix were reproduced in a throwaway copy (VERIFIED live). Screen names and wording updated 2026-12-27 for the new back office.

## Learning objective
Read a hard QA failure, see how it blocks approval, and correct it.

## What we are creating
A dated daily planner that fails on purpose, then a corrected one. (Practice brief 7, *Gentle Focus Daily Planner*; see [practice briefs](00-the-twelve-practice-briefs.md).)

## What we need
The running app. No AI key.

## Steps
1. **Make the failure.** New product → **Productivity** → **Daily planner**. Tick **Dated**, Days 5. Title `Sample Daily Planner TRAP`. Create.
2. **See it.** The product page shows a card tagged **Stopped by a check**. The number beside **Fix** in the menu goes up.
3. **Read it.** The card says what happened, why and what to do. **Show the technical detail** (or the product's Checks tab) shows the exact line:
   `dated_requires_start (hard): Dated planner has no start date`
4. **Try to approve it.** You can't: it never reaches the Review list. (Through the API the refusal text is: *"An automatic check stopped this one, so it can't be approved. It's on the Fix list with the reason."*)
![A product stopped by a check, on Fix](../images/batch-review-qa-failed.png)

5. **Notice a plain remake does not help.** The missing value is a *setting*, not words or design, and the form cannot set a start date.
6. **Fix it.** On the product page press **Make variation**. Untick **Dated** (days 5) and press **Create variation**. Title it `Sample Daily Planner FIXED`.
7. **Clear the old one.** Open **Fix**, find the failed planner under **Needs you**, optionally **Add a note for the AI**, then **Mark done**.

## Expected results (live)
The variation finished **Ready** with **QA Passed**. The failed original stays as history with QA failed 1/3 in the **What the checks mean** summary ("Dated requires start, Hard, 1 / 3").

## What to inspect
The corrected planner: five undated pages, hours 6 to 21, prompts not repeating more than expected.

## Common mistakes
Pressing **Remake as is** (a new seed does not fix a missing start date); editing content (it is not content); pressing **Mark done** before fixing.

## Completion criteria
- [ ] I reproduced the failure and read the exact message.
- [ ] I confirmed Approve is blocked.
- [ ] I fixed it with a variation and cleared the Fix card.

## What I learned
Hard QA failures block approval. A failure caused by a setting needs a corrected setting, not new artwork. **Recommendation (not built):** let the form set a start date.

---
**Previous:** [Lesson 6](06-word-search.md) · **Next:** [Lesson 8: Rework an existing product](08-rework-an-existing-product.md) · **Screens:** [What the checks mean](../B-screens/11-qa-results.md), [Fix](../B-screens/13-rework.md)
