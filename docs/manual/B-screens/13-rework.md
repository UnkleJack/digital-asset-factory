# Fix (was Rework)

**Route:** `/rework` · **Menu:** Check · **Verification:** rebuilt 2026-12-27. The cards, **Try again**, **Remake with a note**, **Add a note for the AI** and the technical detail were clicked in a browser on sample data (VERIFIED). Every message a card can show is read by an automatic test.

![Fix](../images/rework.png)

## 1. What this screen is
Everything the machine stopped or you turned down, one card per product. Each card says **what happened**, **why** and **what to do**, only from what the app recorded. When it does not know why, it says so.

## 2. Why it exists
So failed work cannot quietly disappear, and so you never have to decode an error message to know what to press.

## 3. When to use it
When To do says something came back. Use [Review](12-batch-approval.md) to decide on finished work.

## 4. Before you begin
Nothing.

## 5. Understand the interface

**The tag** says which of three things happened: **Stopped by a check** (it names the check), **Couldn't finish making it** (a step gave up; it says how many times it tried), or **You rejected it** (with your own note).

**The buttons.** The green one is what usually fixes that problem, so it changes from card to card: **Try again**, **Remake with a note** (empty means a fresh try), **Remake as is**, **Edit the words**, **Change design or paper**, **Edit the listing**, **Repackage** or **Start fresh…**.

**The small row**
- **Add a note for the AI** saves a note and changes nothing else.
- **Mark done** takes it off because you dealt with it.
- **Set aside** takes it off without fixing it.
- **Let it go** archives the product. Not deleted.
- **Show the technical detail** shows the exact message the app recorded.

**Being remade.** Once a newer version is being made or is waiting in Review, the card leaves **Needs you** and becomes a line here. Approve the new version and the line clears by itself.

**Done and set-aside items** are hidden. **Show them** at the bottom brings them back, each with **Put back**.

## 6. Step-by-step: clear a card
1. Read **What to do**.
2. Press the green button.
3. Wait for the new version in Review and approve it. The card clears by itself.

## 7. Expected results
The card moves to **Being remade** straight away. If the new version stops too, one card comes back with the new reason and the older versions folded inside it.

## 8. Practical example (sample)
"2027 Weekly Planner. Stopped by a check: No cut-off text. 3 bits of text are cut off or spill out of their boxes, on pages 2, 5."

## 9. Common mistakes
- Pressing **Mark done** on something you have not dealt with.
- Remaking when the problem is a *setting*. See [Lesson 7](../D-lessons/07-run-qa-and-fix-a-problem.md).

## 10. Troubleshooting
| Symptom | Fix |
| --- | --- |
| The same check stops every new version | Change what causes it: the words, the design or paper, or a setting |
| "The AI service kept saying it was too busy" | Try again later, or pick another AI in Settings → AI |
| A card says the app doesn't know why | Open **Show the technical detail** and the [Jobs log](10-production-jobs.md) |

## 11. What happens next
The new version returns to [Review](12-batch-approval.md).

## 12. Completion checklist
- [ ] I know nothing is deleted here.
- [ ] I know what Being remade means.

---
**Previous:** [Review](12-batch-approval.md) · **Next:** [Notes for the AI](14-notes-for-the-ai.md)
