# Product page

**Route:** `/products/:id` (click any product title) · **Verification:** tabs, files, QA and steps captured and read live (VERIFIED). **Edit the words** and **Change design / paper** were NOT exercised (Walkthrough and code only).

![Product page overview](../images/product-overview.png)

## 1. What this screen is
Everything about one product: its versions, files, checks, listings, history and the buttons to change it.

## 2. Why it exists
Production happens in the background. This is where you look inside the result and fix or branch it.

## 3. When to use it
To inspect files, read QA, edit content, change the look, make a variation, or archive. To approve, use Review.

## 4. Before you begin
Have the product made (status Ready, or Failed if you are investigating).

## 5. Understand the interface

**Under the title:** type, category, audience, theme, status, license, brief answers. A dated product shows a **new edition** banner with the dates it covers.

**Buttons**

| Button | What it does | Consequence |
| --- | --- | --- |
| **Remake with a note** | Opens a window with a **Note to the AI** box. It shows on every active product. The note steers the new version's words and listing; leave it empty for a fresh try. The AI reads the note first and gives a tip if it is vague; you can send it anyway. A line under the box says what the AI can change on this kind of product: on mandalas, mazes, patterns and imports it only writes the listing (a remake with a note still draws fresh pages from a new random seed), and on no product can it change the page layout. | New version, through QA, into Review |
| **Edit the words** | Opens the visual word editor with a live preview. On products whose words the AI writes, **Ask the AI to rewrite** at the top takes a note (for example "make the weekly focus lines about fitness"); the AI rewrites the words in the form, keeps the rest, and nothing is saved until you press a Save button (**Undo the AI's rewrite** puts the old words back). **Save as new version** makes a new version, redraws, re-runs QA; when the AI rewrote the words, the version records that. | **Withdraws any approval** of the current version |
| **Change design / paper** | Pick another design system, paper, orientation or grayscale with a preview, or type how it should look in **Describe the look** and press **Suggest a look**: the AI picks a design and paper and fills in the boxes, and you change them or keep them. **Re-render as new version** keeps content, changes only the look. | New version; approval withdrawn |
| **Make variation** | A separate product linked to this one. It must differ in design, audience, theme, paper, settings or an optional **Note to the AI** (the AI may give a tip first); a new title alone is not a variation. On products where the AI only writes the listing, a note alone doesn't count. | A variation always draws **new random art**; it keeps the brief |
| **Bundle with…** | Opens Build a pack with this product ticked | Hidden on packs |
| **Archive** | Hides it under Archived (asks first). On an archived product it says **Restore**. | Reversible |

**Version dropdown.** Lists every version and its status (for example *v1 · Approved (current)*). Picking an older one shows a blue banner.

**Banners.** Blue **In production** (updates itself). When the current version is on Fix, the same card sits at the top of the page: what happened, why, what to do, and the button that fixes it. A remake does not cover a failure caused by a *setting* (see the dated daily planner in [Lesson 7](../D-lessons/07-run-qa-and-fix-a-problem.md)); there, make a **variation** with the setting corrected.

![A QA-failed product](../images/product-qa-failed.png)

**Tabs**
- **Overview:** **Show N page previews** (click one for full size); **Files** (each file with **Download**, plus Design, Paper, Seed, License); **Production steps** (six jobs with attempts); **Tags**; **Listing images**; **Marketing kit**.
- **QA:** every check from every run, failures and warnings marked.

  ![Checks tab](../images/product-qa.png)
- **Listings:** one card per marketplace: title, price, tags, who wrote the copy, and a **What you keep after the marketplace's fees** line. **Edit listing** opens the editor ([Listings & posting](15-marketplace-listings.md)).

  ![Listings tab](../images/product-listings.png)
- **Provenance & cost:** who or what wrote the content, every AI call with tokens and estimated cost, where each file came from. Cost is estimated from your price table, not an invoice.
- **Authorship:** one record per picture: every version the machine made, your sketch and working files, what you changed by hand, and a summary of what to claim and what to say a machine made. Only you can add a step by a person. Full steps are in the [walkthrough](../../guide/WALKTHROUGH.md#authorship-records).
- **History & related:** versions with notes, related products, near-duplicates ("consider merging"), products in the same category and the batches it has been in.

**Tags card.** Tags decide which packs a product can join. Tags from the product itself are fixed; ones you add have an **x**. **Suggest with AI** needs a key.

**Marketing kit.** Three Pinterest pins (1000 x 1500 PNG) plus `pinterest-copy.txt`, `launch-email.txt` and `social-and-video.txt` (a 20-second video script). Built from real pages with **no AI** and no claims about sales or reviews. **Never** in the customer's download.

## 6. Step-by-step: inspect a finished product
1. Open the product. Check the version pill says Ready and QA Passed.
2. Press **Show N page previews**; click through.
3. Open **QA** and scan for yellow lines.
4. Open **Listings**; read the title and fee line.
5. Open **Files**; download the PDF and read it at full size.

## 7. Expected results
Six steps Succeeded; files as listed in [Files and formats](../E-reference/05-files-and-formats.md).

## 8. Practical example (sample)
The sample mandala pack: 7-page PDF, six SVGs, ZIP, 8 listing images (2000 x 2000), 3 pins, 2 listings.

## 9. Common mistakes
- Editing an approved product and forgetting it cancels the approval.
- Judging a product from previews only.
- Making a "variation" and expecting the same pictures.

## 10. Troubleshooting
| Symptom | Fix |
| --- | --- |
| **Couldn't finish making it** | **Try again**; if it stops again read the error under Production steps |
| QA failed on a setting | Make a variation with the fixed setting |
| Missing previews | Press the preview button (they load on request) |

## 11. What happens next
Decide in [Review](12-batch-approval.md).

## 12. Completion checklist
- [ ] I read QA and listings.
- [ ] I opened the PDF itself.
- [ ] I know which buttons cancel an approval.

---
**Previous:** [Products](05-product-library.md) · **Next:** [Imports](07-imports.md)
