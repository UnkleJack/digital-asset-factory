# Common errors and recovery

**Verification:** messages read from the code. The approval, editing, packing and publishing ones were rewritten in plain words on 2026-12-27. The ones marked ✓ were also seen in the running app.

How to read an error: the app returns a short **code** and a **message**. The message is what you see. Details go to the log (Settings → System → Application log, or `data/logs/*.jsonl`, with secrets removed).

## Messages by situation

**No AI key**
| Message | Meaning and fix |
| --- | --- |
| "No AI text provider has an API key (Settings → AI)." | Add a key |
| "No AI image provider is configured (Settings → AI)." | Add an image key |
| "Illustrated coloring pages need an image provider. Configure one in Settings → AI." | Same, for that type |
| "Reading your notes needs an AI provider key" | Add a key to use *Read my notes now* |
| To do: "AI text generation is not active ... used the built-in content library" ✓ | Not an error; products still work |

**Key or limit problems**
| Message | Meaning and fix |
| --- | --- |
| "Key rejected: ..." | The key is wrong or expired; re-enter it |
| "The request timed out." / "Could not reach the API" | Network or provider problem; usually retries |
| "skipped: reached today's limit of N calls set in Settings → AI → Generation → pacing" | Provider's daily cap; the next provider answers |
| "skipped: cooling down after a rate limit until HH:MM UTC" | Resting after "too many requests" |
| "AI: None of the N providers could answer. ..." | Every provider failed; read each reason |
| "The model did not return valid JSON." | Retried up to 2 times automatically |
| "Skipped: this production run reached its cost limit" | Raise the plan's limit |

**QA and approval**
| Message | Fix |
| --- | --- |
| "An automatic check stopped this one, so it can't be approved. It's on the Fix list with the reason." | Open Fix and read the card ([Lesson 7](../D-lessons/07-run-qa-and-fix-a-problem.md)) |
| "N things need a look first. Fix them, or tick the box that says you're fine with them, then approve." | Accept or fix |
| "There's a newer version of this product, so this one can't be decided any more." | Open the newest |
| "It's still being made. Try again when it's finished." | Wait |
| "Say why you're rejecting it: which part is wrong, and what's wrong with it." | Write a reason; the box can't be empty |
| "This could be more specific. …" (A tip from the AI) | Advice only: go back and edit, or send it anyway |
| "…changed since you approved it…, or was never approved. Approve it in Review first." | Re-approve after your edit |
| "…has things you haven't looked at yet. Open it in Review and tick "These are fine"." | Do that |
| "The … listing breaks that shop's rules: …" | Edit the listing, or untick that shop |

**Rendering and files**
| Message | Fix |
| --- | --- |
| "Google Chrome or Microsoft Edge was not found at ..." | Install Chrome or set Settings → Making → Rendering → Chrome path |
| "Rendering failed: ..." | Transient; retried. If it persists, read the Jobs log |
| "No deliverable PDF was produced" / "PDF could not be opened" | A render step failed; Retry it |
| "N file(s) missing or changed on disk" | Files were moved or edited outside the app; restore from a backup |

**Starting the app**
| Message | Fix |
| --- | --- |
| "Port 4317 is already in use. Another copy may be running, or set DAF_PORT" | Open `http://127.0.0.1:4317`; or quit the other copy |
| "Asset Foundry is already running (process N) on this data folder." | Close it first |
| "The app server is not responding. Is Asset Foundry still running?" | Restart it |
| "Something went wrong. The details were written to the log" | Check Logs |
| Database integrity error at start-up | Restore the latest backup |

**Publishing**
| Message | Fix |
| --- | --- |
| "Publishing is locked, so nothing can be posted or exported." | Unlock it at the top of Listings & posting |
| "Etsy direct publishing is not available ... Use the export package and then record the publication." ✓ | Expected; use export |
| "Gumroad direct publishing is off. Turn it on in Settings → Selling → Marketplaces → Gumroad ..." ✓ | Enable it, or export |
| "That address isn't on Etsy. Paste the listing's own address from there." | Paste the real marketplace address |
| "The last try didn't tell us if it worked…" | Check the shop, then answer **Did it go up?** |
| "the access token was rejected" (Gumroad) | New token in Gumroad, save in Integrations |
| "Gmail refused the login" | Use the 16-letter app password |
| "The monthly web-search budget ... is used up" | Raise the cap or wait for the 1st (midnight UTC) |
| "None of the web-search sites answered" | Check the internet connection or network filter; nothing was counted |

## Recovery procedures
1. **Always back up first** ([Backups](08-backups-and-data-safety.md)).
2. **A product is stuck:** product page, Production steps → Jobs log → read the error → Retry or fix the cause.
3. **A product failed QA:** read the check; fix the setting or remake it from Fix.
4. **Products vanished from the app but their folders remain** (this happened on 2026-10-29): quit the app; `npm run backup`; `npm run restore-products` (a dry run); then `npm run restore-products -- --apply` (backs up first).
5. **The app will not start after a bad change:** restore the newest backup: quit, `npm run restore`, then `npm run restore -- <backup-name>`. Your current data is moved aside, not deleted.
6. **Never** run `npm audit fix`, edit or renumber an applied migration, or rename the `data/` folder, the Keychain service or the package name (Constitution Article 5).

---
**Previous:** [Publishing and marketplaces](06-publishing-and-marketplaces.md) · **Next:** [Backups and data safety](08-backups-and-data-safety.md)
