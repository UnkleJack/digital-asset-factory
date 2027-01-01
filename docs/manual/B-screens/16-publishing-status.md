# Listings & posting (Posting tab, was Publishing status)

**Route:** `/publishing` · **Menu:** Sell · **Verification:** screen captured live. Export, the two direct-publish refusals, a bad link, and recording a publication were exercised through the app's API (VERIFIED). Direct Gumroad posting was NOT run (it is switched off by default and has never been proven against a live account: NOT VERIFIED).

![Listings & posting → Posting](../images/publishing.png)

## 1. What this screen is
Export packages, recorded publications, and sorting out publish attempts with an unknown result. Every action here needs a valid approval for that exact version and listing.

## 2. Why it exists
So "published" in Foundry always means you decided it, and so a crash during posting can never create a duplicate listing.

## 3. When to use it
After approving. Daily or whenever you post something.

## 4. Before you begin
An **approved** listing. Without one the row says **Needs approval**.

## 5. Understand the interface

**New on 2026-12-06:** **What the buttons on each listing do** explains Export package (a ZIP; press Download to save it), Publish directly (Gumroad only; every reason it is greyed out) and I posted it myself (a manual address, never checked).

**Marketplace cards** at the top say how each marketplace works:
- **Etsy:** *Export package + manual publishing.* Direct Etsy publishing is not built (it needs an approved Etsy Open API app, OAuth and a real-shop check). The two Etsy keys in Settings are marked "not used yet".
- **Gumroad:** *Direct publishing available. Turn on in Settings → Integrations.* Posts through Gumroad's API with your token. Cover images cannot be set through the API; add one in Gumroad. **Not yet confirmed against a live account.**
- **Generic / other shop:** *Export-only*: a ZIP with files, images and a `catalog.csv` row.

**The list.** Product, marketplace and listing title (click to open the editor), status, approval, live link ("Verified by API" or "Recorded manually — not verified by the app"), last action.

**Buttons**

| Button | What it does |
| --- | --- |
| **Export package** | Builds the upload ZIP for this approval and downloads it. If one exists for this approval it is reused. |
| **Download** | Downloads the package again |
| **I posted it myself** | After you put it up, paste the live address and press **Save**. The app marks it *published manually* and does **not** check it is live. The address must be on that marketplace's own site. |
| **Publish directly** | Posts through the marketplace's API. Only Gumroad, and only when switched on |
| **Did it go up?** | Appears when we sent it to the shop and never heard back. Look at the shop, then paste the address and press **It's live**, or press **It isn't there** |

**Pinterest pins** (new on 2026-12-08), a card under the list. Every packaged product's marketing kit has three pins (1000 x 1500). A product shows up here once one of its listings has a live address (recorded with **I posted it myself**, or returned by Gumroad). Tabs: **Waiting**, **Posted**, **All**. For each product: the board from Settings → Selling → Pinterest boards (with **Copy**), the search words, and a **Link to** choice when it is live on more than one marketplace. For each pin: the image (click to preview), **Download image**, and the title, description and full link (live address plus the tracking ending), each with **Copy**. **Mark posted** asks for the board and, if you like, the pin's address on Pinterest, then moves the pin to Posted; **Undo** puts it back. The app never contacts Pinterest and the Publishing lock does not apply, because it only keeps a record of what you posted yourself.

**What is in an export package** (live, Etsy): `files/` (the customer ZIP), `images/01.png`, `02.png`, `03.png`, `listing.json`, `listing.txt`, and `PUBLISHING_STEPS.md`, a numbered checklist for that marketplace (open Shop Manager, upload the photos in order, paste the title block, choose "Digital files", set the price, upload the files, preview and publish, then come back and I posted it myself).

> **Consequence:** the app never retries blindly. A publish with an unknown outcome is held in **Needs reconciliation** until you answer, so duplicates are impossible.

**Live tab** (new on 2026-12-30, `/live`). What is up, grouped by platform. Gumroad rows can be checked from here (**Check on Gumroad**, **Check all on Gumroad**): Live, Draft or Deleted, with the time. Every other platform shows only what you told the app. **Find my other Gumroad products** lists what your account has that isn't here yet, for you to tick. **Add something I posted elsewhere** takes any platform. **I took it down** keeps the row and is only a note. Items added here don't count in Sales. The Gumroad parts were tested against a stand-in server, not a live account.

## 6. Step-by-step: publish by export
1. Approve the listing ([Review](12-batch-approval.md)).
2. On this page press **Export package** for that row. A ZIP downloads.
3. Unzip it and follow `PUBLISHING_STEPS.md` on the marketplace.
4. Copy the live listing's address.
5. Press **I posted it myself**, paste the address, press **Save**.

## 6b. Step-by-step: post a pin
1. Record the publication (step 5 above). The product's pins appear under **Pinterest pins → Waiting**.
2. Press **Download image** on a pin.
3. On Pinterest press **Create → Pin**, drop the image in, then paste the **Title**, **Description** and **Link** with the Copy buttons and pick the board.
4. Publish (or schedule) it on Pinterest.
5. Back here press **Mark posted**, check the board, optionally paste the pin's address, and confirm.

## 7. Expected results (live)
- Export built a ZIP and returned its id.
- Recording `https://example.com/not-etsy` was refused. It now says *"That address isn't on Etsy. Paste the listing's own address from there."*.
- Recording an `etsy.com` address changed the listing to **Published (manual, unverified)**; To do and Sales now count it.
- Pressing **Publish directly** on Etsy returned: *"Etsy direct publishing is not available... Use the export package and then record the publication."* On Gumroad (off) it returned: *"Gumroad direct publishing is off. Turn it on in Settings → Selling → Marketplaces → Gumroad → 'Auto publish enabled'..."*

## 8. Practical example (sample)
The sample mandala: exported for Etsy, then recorded with a made-up `etsy.com/listing/...` address. **Sample data: no real listing was created.**

## 9. Common mistakes
- Forgetting **I posted it myself** after posting, so Foundry never knows.
- Editing a listing after approval (the approval is withdrawn and Export is blocked).
- Believing "Published (manual)" means verified.
- Posting the same pin twice. Pinterest treats the same picture with the same link as repetitive; each pin is meant to go out once.

## 10. Troubleshooting
| Message | Meaning and fix |
| --- | --- |
| "…changed since you approved it…, or was never approved" | Approve it again in Review |
| "…has things you haven't looked at yet" | Open it in Review and tick **These are fine** |
| "The last try didn't tell us if it worked…" | Check the shop, then answer **Did it go up?** |
| "Gumroad ... access token was rejected" | Create a new token in Gumroad and save it in Settings → Integrations |

## 11. What happens next
[Sales](17-analytics.md). Lesson: [Export or publish a finished product](../D-lessons/12-export-or-publish.md).

## 12. Completion checklist
- [ ] Export downloaded and followed.
- [ ] Publication recorded with the real address.
- [ ] I know Gumroad direct posting is unproven.

---
**Previous:** [Listings & posting](15-marketplace-listings.md) · **Next:** [Sales](17-analytics.md) · **Related:** [Publishing and marketplaces](../E-reference/06-publishing-and-marketplaces.md)
