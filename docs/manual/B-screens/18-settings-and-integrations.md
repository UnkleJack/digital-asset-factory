# Settings (was Settings & integrations)

**Route:** `/settings` (18 tabs; `?tab=` links) · **Menu:** Backstage · **Verification:** tab list read from the live page; several tabs captured (VERIFIED). Saving settings, keys and live provider tests were NOT run. Provider detail is in [Providers and keys](../E-reference/04-providers-and-keys.md).

![Settings, AI](../images/settings-ai.png)

## 1. What this screen is
Keys, connections and every option. Everything is stored on this computer. **API keys go into the macOS Keychain** and are never shown again once saved.

## 2. Why it exists
So behaviour (which AI answers, how packs form, how listings are checked) can change without editing code.

## 3. When to use it
At setup, and when a provider, price or rule changes.

## 4. Before you begin
Know which keys you have. A key is a password for one service. Never paste one into a note, chat or file in the project.

## 5. Understand the interface

**New on 2026-12-06 (stage 5):** **Check the free AIs** (AI tab): one real call to each free picture AI and picture-reading model; the table shows what happened and when each last worked, and **Use this one** picks a picture reader that passed. **Check listings on Gumroad** (Integrations) reads back whether each product the app put on Gumroad is live, a draft or deleted; it changes nothing there. With Publish immediately off, new Gumroad products are hidden drafts.

**New on 2026-12-06:** **What would I keep?** (Selling): what each marketplace takes from one sale at a price you type, and what is left (published fees only). Rendering, QA, Packing and fee fields each have a plain one-line hint. **License text** has Read buttons for the three licenses.

**The 8 tabs** (since 2026-12-06; there were 16): **General**; **AI** (AI providers, Generation); **Integrations**; **Making** (Rendering, Packing, Scheduler); **Quality & rules** (QA, Scoring, Compliance); **Selling** (Marketplaces and fees, Pinterest boards, License text, New editions, Sales); **Backups**; **System**. A tab with several parts lists them at the top; click one to jump to it. An old link such as `/settings?tab=qa` opens the tab that holds that part and scrolls to it. (The Arcade tab moved into the arcade as its **OPTIONS** button, and Logs & audit became two buttons on System, on 2026-12-05.)

The table below lists each part, in the order of the tabs.

**Plain form parts** (Generation, Rendering, QA, Scoring, Marketplaces, Scheduler, Packing, License text, New editions, Compliance, Sales) are built from the settings themselves: a one-line explanation, **Save**, and **Reset to defaults** (asks first). Boxes marked "one per line" take a list; boxes marked "(JSON)" say "not valid JSON yet" until complete.

| Part (tab) | What is in it |
| --- | --- |
| **General** | **Appearance** (a theme and text size for the back office and, separately, the arcade; Dark is the soft one for a dark room, and it dims product pages on screen), **Shop** (name printed on every footer and in the license, time zone, currency, this computer's name), **New product defaults**, **Behavior** (rows per list) and **Master switches** (the Publishing lock, and **Pause AI**) |
| **AI providers** (AI) | A write-only key box per provider (free or paid marked, with a "get a key" link, Saved or Not set). **Test text provider**, **Test image provider**, **Test picture-reading AI**: each makes **one real API call** and reports whether it worked, which model answered and how long it took. If your first choice fails and a backup answers, it says so |
| **Integrations** | Keys for Gumroad, Tavily, Exa, Brave Search, the Gmail app password, and two Etsy keys (not used yet). A **Gumroad** card (allow posting, post automatically on approval, publish immediately or as drafts, **Test token**, **Pull sales now**). An **Email** card (sending Gmail address, From name, **Send a test email**) |
| **Generation** (AI) | First-choice text and image provider, fallback order for each, **allowPaidFallback**, pacing limits, what to do with no key (*deterministic*: use the built-in library; *fail*: stop the job), each provider's model and backup models, the picture-reading AI (Vision), and an Advanced AI price table used only to estimate cost |
| **Rendering** (Making) | Chrome's path, how many pages render at once, preview resolution and pages, page timeout |
| **QA** (Quality & rules) | Near-duplicate thresholds, spelling on or off and the allowlist (one word per line), minimum image DPI, line-art limit, margin tolerance |
| **Scoring** (Quality & rules) | Weights per score factor, minimum score (60) and confidence (0.35) |
| **Marketplaces** (Selling) | The **Publishing lock** banner (locked by default: nothing is posted or exported until you unlock it), each marketplace on or off, its listing rules, Gumroad posting options, **default price per product type (cents)**, and **fees** (the numbers behind "what you keep") |
| **Scheduler** (Making) | How often plans are checked, catch-up window, retries, jobs at once, weekly clean-up of old test copies |
| **Packing** (Making) | Automatic feeding, carts, pack sizes, how closely tags must match, cooldowns |
| **Pinterest boards** (Selling) | The Pinterest board for each product category, typed exactly as named on Pinterest, plus a **fallback board** for blank categories and new categories. Used by the Pin queue on Listings & posting → Posting. Nothing here contacts Pinterest |
| **License text** (Selling) | A list of products that **need repackaging with correct license** (with **Repackage all**), then the license in a download, one each for personal, classroom and commercial use. `{{shopName}}` and `{{year}}` are filled in. **Classroom and commercial texts are unreviewed drafts**, and QA warns until you edit them. What "commercial" allows is **your** decision |
| **New editions** (Selling) | Days before a dated product's last date that it appears under "Due for a new edition" (90) |
| **Compliance** (Quality & rules) | Blocked terms, one per line (trademarks, licensed characters, brands) |
| **Sales** (Selling) | Evidence needed before a recommendation |
| **Backups** | One rolling backup: **Back up now** updates it in place, **See what's inside**, the **Backup folder** (a cloud-synced folder gives an off-computer copy), and the old full copies with **Delete**. See [Backups](../E-reference/08-backups-and-data-safety.md) |
| **System** | Node version, platform, data folder, where secrets are kept, Chrome found, schema, record counts; **Application log** and **Audit trail** buttons (each opens a pop-up); **Use from another computer** (access token, public web address) |

**Tab pictures (sample copy, no keys saved):**

![Generation](../images/settings-generation.png)
![Integrations](../images/settings-integrations.png)
![License text](../images/settings-license.png)
![Arcade tab](../images/settings-arcade.png)
![Backups](../images/settings-backups.png)
![System](../images/settings-system.png)

## 6. Step-by-step: add a first AI key (NVIDIA first)
1. Open **AI providers**. Find the **NVIDIA** row and press its **Get a key** link.
2. Paste the key and press **Save**. The pill becomes **Saved**.
3. Open **Generation** and check **Text provider** is **nvidia** (the default). Its default model is Nemotron 3 Ultra, with MiniMax as a backup model on the same key (the app tries it before moving to the next provider).
4. Back on AI providers, press **Test text provider**. "Working" means ready.

> **Consequences.** A test makes one real call that may use free-tier credit. Never turn on **allowPaidFallback** unless you accept charges: Anthropic is paid and is never used as a backup otherwise.

## 7. Expected results
The AI note on To do disappears, and its strip names the model that writes the words.

## 8. Practical example (sample)
NVIDIA first, Gemini and OpenRouter as extra backups so a daily limit at one never stops production.

## 9. Common mistakes
- Putting Groq first (your standing choice is NVIDIA first; Groq is a late backup).
- Saving a key that has spaces or quotes. (The Gmail app password's spaces are stripped for you; other keys should be pasted exactly.)
- Expecting **Test** to be free.

## 10. Troubleshooting
| Symptom | Fix |
| --- | --- |
| Test fails but a backup answered | First provider's key or model is wrong; read the message |
| Can't save a key | Keys must be 8 to 4096 characters of letters, digits and `. _ ~ + / = : -` |
| "Chrome not found" | Settings → Making → Rendering → Chrome path |

## 11. What happens next
Back to To do to confirm AI is active.

## 12. Completion checklist
- [ ] At least one text key saved and tested.
- [ ] I know which tab holds license text, fees and backups.
- [ ] I did not enable paid fallback by accident.

---
**Previous:** [Sales](17-analytics.md) · **Next:** [Missions](19-missions.md)
