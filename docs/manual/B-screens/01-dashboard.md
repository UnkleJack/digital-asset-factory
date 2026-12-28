# To do (was Dashboard)

**Route:** `/` · **Menu:** top · **Verification:** rebuilt 2026-12-27. Lines, buttons and counts were checked in a browser on a throwaway copy with sample data (VERIFIED). The Ask B.M.O. card was checked earlier against a stand-in AI (PARTIALLY VERIFIED).

![To do with sample data](../images/dashboard.png)

## 1. What this screen is
A list of what needs you right now, most urgent first. Each line has one button that takes you to that work. It refreshes itself every few seconds.

## 2. Why it exists
So you never have to open eight screens to find out whether anything is waiting. It replaced the big-button start screen on 2026-12-27; every screen is now named in the menu on the left instead.

## 3. When to use it
Open it first each day and work down the list. An empty list says **Nothing needs you right now.**

## 4. Before you begin
Nothing. A brand-new copy has an empty list and a note that no AI is set up. That is normal.

## 5. Understand the interface

**You're here to / What happens next.** Two short lines under the title. Every screen has them.

**Banners** (each shows only when it applies)

| Banner | Means | Fix |
| --- | --- | --- |
| No text AI is working | Products are made from the built-in content library and are labelled that way. | The link opens Settings → AI |
| **The factory can't find Google Chrome** | PDFs cannot be made. | Install Chrome, or set its path in Settings → Making → Rendering |

**The list.** A line shows only when its number is above zero.

| Line | Goes to |
| --- | --- |
| Listings that may or may not have gone up | [Listings & posting](16-publishing-status.md) |
| Products waiting for your OK | [Review](12-batch-approval.md) |
| Products that came back and need you | [Fix](13-rework.md) |
| Approved products with something you never looked at | Review |
| Saved ideas that need a product type | [Ideas](04-research-and-opportunities.md) |
| Full packs waiting for you (only when packs don't finish themselves) | [Packs](08-factory-floor.md) |
| Listings approved but not posted | Listings & posting |

**Moving along by itself.** Products being remade, packs filling up, ideas you haven't made. Nothing to do here.

**The strip.** Making now, which AI writes the words, and the next planned run.

**Ask B.M.O.** A chat with the same advisor as the arcade's [B.M.O. screen](arcade/06-bmo.md), using the same server and rules:

- It answers only from what the factory has recorded and says when it has no data. Money, tax and income questions get "no data yet".
- A suggested action is a card with **Yes, do it**, **Save for later** and **No**. **Nothing runs until you press Yes on that card**, and each card answers once.
- **Saved ideas (N)** is the same list as SAVED IDEAS in the arcade. **New chat** clears the conversation, which is never saved.
- It needs a working text AI provider.

**Factory numbers** (folded). Products, being made, approved, live listings, recent stops, the AI cost over 30 days, recent scheduled runs, and **Connections**: whether text AI, image AI and Chrome are ready, and which shops the app can post to.

## 6. Step-by-step: your morning check
1. Read any banner first.
2. Work down the list from the top. Each button opens the right screen.
3. When you come back, the line has gone or its number is smaller.

## 7. Expected results
Lines appear and disappear within a few seconds of anything changing.

## 8. Practical example (sample data)
"2 products are waiting for your OK", "3 products came back and need you: 1 was stopped by a check, 1 couldn't be finished, 1 you turned down", "6 listings are approved but not posted".

## 9. Common mistakes
- Reading an empty list as "nothing is for sale". It means nothing needs a decision. Live listings are under Factory numbers.
- Treating the Image AI row as a promise that images are free. It only says which provider would answer next.

## 10. Troubleshooting
| Problem | Do this |
| --- | --- |
| Numbers frozen | The app server may have stopped. Check Terminal; restart with `npm start`. |
| Chrome banner | Install Chrome in /Applications, or Settings → Making → Rendering → Chrome path. |
| Empty, but you have products | Check you are on the right copy of the app (port and data folder). |

## 11. What happens next
Usually [Review](12-batch-approval.md), then [Fix](13-rework.md).

## 12. Completion checklist
- [ ] I read every banner.
- [ ] I know what each line opens.
- [ ] I know whether AI text and Chrome are ready.

---
**Next:** [Schedule](02-production-calendar.md) · **Related:** [Settings](18-settings-and-integrations.md), [Jobs log](10-production-jobs.md)
