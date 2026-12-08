# Constitution of Asset Foundry

This is the canonical record of what Asset Foundry is, where it lives, the rules it runs by, and where it stands. Where any other file, plan, note or chat disagrees with it, this file wins.

**Amending it.** Only the owner (GitHub `UnkleJack`) changes Articles 1 to 6. Each change is dated in the Amendment log at the bottom. Articles 7 to 9 describe the current state. Whoever merges a change that makes them untrue updates them in the same pull request.

---

## Article 1: Names

Adopted 2026-11-03.

1. **Asset Foundry** is the canonical name of the whole program suite. Short form: **Foundry**.
2. **The factory** is the production engine inside the suite. That covers making, checking, packing and publishing assets. Its full name is **Digital Asset Factory**, short form **DAF**. People say "Foundry" and "factory" interchangeably; in code and docs the suite is Asset Foundry and the engine is the factory.
3. **HAPPY DAFFY** is the name of the arcade game, the cabinet at `/arcade`. It is always written in capitals.
4. **The names live in one file:** `src/core/brand.ts` (`SUITE_NAME`, `SUITE_SHORT_NAME`, `ENGINE_NAME`, `ENGINE_SHORT_NAME`, `ARCADE_GAME_NAME`). Code that shows a name to a person imports it from there. The only places the name is typed out by hand are files that cannot import code: `web/index.html`, the start scripts and the docs. `tests/brand.test.ts` checks the names.
5. **Internal identifiers keep the old spelling, and nobody renames them:**
   - the npm package name `digital-asset-factory`
   - the macOS Keychain service `digital-asset-factory`, which holds the saved API keys
   - the `data/` folder
   - any database migration that has already been applied
   - the GitHub repository `UnkleJack/digital-asset-factory`

   Renaming any of them would lose saved keys, orphan the data, or stop the app from starting.

## Article 2: One source of truth

Adopted 2026-11-03.

1. **GitHub `main` is the master copy of the code.** If it isn't on `main`, it isn't part of Asset Foundry yet.
2. **The Mac folder is the one working copy:** `/Users/jadeddragon/Projects/digital-asset-factory`. It runs the app and gets code only by `git pull` from `main`. It is also the only home of `data/`, which holds the database, product files, backups and secrets. `data/` is never committed to git.
3. **Changes flow one way:** a branch, then a pull request, then a merge to `main`, then `git pull` on the Mac. A branch is temporary. Once its pull request is merged or closed, the branch is deleted.
4. **These are not working copies, and nothing is pulled from them:**
   - `/mnt/project-files/digital-asset-factory/` in the Claude project. It is a snapshot from 2026-11-01 with old docs and about 73 MB of product folders. It is kept only as a partial off-Mac copy of those files until `data/` has a real backup.
   - Claude cloud sessions. They are temporary and get thrown away.
   - `UnkleJack/foundry-sandbox-66f765` and `UnkleJack/foundry-sandbox-d15b61`. These are Azure AI Foundry starter repos and are not part of this project. The owner has said they can be deleted.
   - The archive tags on GitHub (`archive/pass-2-3-implementation`, `archive/recover-stashed-build`). These are history, not something to build on.
5. **Pull after every merge.** After a merge, the Mac runs `git pull`, then `npm ci`, then `./start.sh`.

## Article 3: What the suite is made of

Adopted 2026-11-03.

Asset Foundry has three layers.

| Layer | What it is | Where |
| --- | --- | --- |
| **The factory** (engine) | Makes products, runs QA, packages them, writes listings, handles approvals, publishing, scheduling, research, analytics and imports | `src/` |
| **The back office** | The 17 working screens in the sidebar: Dashboard, Production calendar, Research digest, Research & opportunities, Product library, Imports, Factory floor, Templates, Production jobs, QA results, Batch approval, Rework, Notes for the AI, Marketplace listings, Publishing status, Analytics, Settings. Beside them are two sub-pages, Product detail and Batch review, and the Missions page, which the arcade shares | `web/src/pages/` |
| **HAPPY DAFFY** (arcade) | A game-style front end over the same engine. It is for making things, asking AI for advice, and learning every part of the suite by playing it | `web/src/arcade/`, `src/engine/arcade/` |

The arcade sits **beside** the back office and does not replace it. Each links to the other. The design source for the arcade is `docs/ASSET_FOUNDRY_UX_SPEC.md`, the owner's UX spec dated 2026-11-03.

**Characters**, as the owner defined them on 2026-11-03. Picking a character limits which projects you can see.

| Character | Scope |
| --- | --- |
| **IDE** | Coding projects, code-built assets and tool-building tasks |
| **AI CHATBOT** | A chat built into the suite for running ideas past it and getting advice, direction and suggestions. The owner wants it to eventually answer anything about how the business and the software are doing, like a secretary or office manager with specialist staff under it |
| **DAF** | The production floor, where the work gets done and the assets get made |

## Article 4: The product line

Adopted 2026-11-03.

1. **The factory must keep making everything it already makes.** New features must not break or drop a product type.
2. These are the product types registered today (`src/engine/producttypes/`):
   - **Activity:** mandala-coloring, maze-activity, word-search, illustrated-coloring
   - **Geometric patterns:** geometric-pattern-art (one type with a `family` and a `mode` setting, per D1 and D2)
   - **Dated:** monthly-calendar, weekly-planner, daily-planner
   - **Lists and trackers:** habit-tracker, todo-checklist, cleaning-schedule, home-inventory, guided-journal, goal-planner
   - **School & Study:** assignment-tracker, timetable, reading-log (build list B1, added 2026-11-10)
   - **Structured:** budget-planner, invoice-template
   - **Food & Cooking** (catalog, added 2026-11-18): pantry-inventory, freezer-inventory, baking-log, weekly-meal-plan, monthly-meal-plan, meal-prep-worksheet, grocery-list, recipe-book, kitchen-conversions
   - **Small business** (catalog, 2026-11-18, in the Finance & Business category): order-tracker, inventory-tracker, sales-log, expense-log, customer-follow-up, content-calendar, service-menu, client-intake-form, appointment-planner, project-tracker, business-plan, pricing-worksheet, business-checklist
   - **Health & Fitness** (catalog, 2026-11-18): workout-log, running-log, water-tracker, sleep-log, fitness-planner, wellness-journal, daily-routine
   - **Other:** imported-coloring (images made in other tools), bundle (packs)
3. **New kinds of asset are added as modules** through the product-type registry. Geometric pattern art was added this way (2026-11-10); the planned 8-bit and 16-bit sprites and a Unity pipeline will be too. Nothing gets hardwired to mandalas or to any one type.
4. **Locked decisions from 2026-10-28** (see `docs/plans/2026-10-28-audit-mandala-geometric-ship.md`):
   - **D1.** Geometric pattern art serves both coloring line art and decor or wall-art prints, through a `mode` parameter.
   - **D2.** It is one product type, `geometric-pattern-art`, with a `family` parameter.
   - **D3.** "Shipped" means self-use plus a portable package. An Electron app is out of scope.

## Article 5: Standing rules

Adopted 2026-11-03. Each rule records something the owner decided or something that went wrong before.

1. **A person approves before anything is published.** QA failures block approval, and any material edit cancels an existing approval.
2. **Nothing is invented.** Where a value is unknown or marked TBD in the spec (XP amounts, stat formulas, thresholds, scores), it shows as blank or "unavailable" and is never filled in with made-up numbers. Test data is always labelled as test data.
3. **Ambiguities go to the owner before work starts.** Anything unclear, missing or contradictory gets raised first, never guessed at.
4. **Node 26** is required (`.nvmrc`).
5. **Never run `npm audit fix` or `npm audit fix --force`.** On 2026-11-01 it downgraded `@fastify/static` to an incompatible, vulnerable version. The remaining glob/minimatch warnings have no non-breaking fix and are left alone.
6. **Never renumber or edit a migration that has already been applied.** Add a new number instead. A renumber on 2026-10-29 stopped the app from starting.
7. **Back up before touching data.** `npm run backup` comes before moving, renaming or restoring anything in `data/`. The `tidy-folders` and `restore-products` commands are dry runs unless given `--apply`, and `--apply` backs up first.
8. **Secrets stay out of git and out of imports.** API keys live in the Keychain, or in DPAPI on Windows. A Google OAuth `client_secret` file is never imported.
9. **Arcade rules locked by the spec:**
   - The arcade is always dark.
   - Insert Coin is only a theme button and never changes credits.
   - Credits N are the bottleneck provider's real remaining headroom. Until that is built, the meter shows a test number labelled TEST.
   - Start locks when N = 0.
   - A rejection needs a specific reason of at least two sentences.
   - Delete is never counted as a rejection and never earns credits.
   - The laziness failsafe adds friction but never changes an asset and never scolds.
10. **Asset folders are named after what they are:** `products/<category>/<name>_<date>`, with no `prd_` ids and no `v1` folders.

## Article 6: How work gets done

Adopted 2026-11-03.

1. Every change goes in on a pull request and runs `npm run typecheck` and `npm test` before merging. UI changes are checked in a real browser.
2. Merging to `main` needs the owner's go-ahead.
3. When a pull request changes what Article 8 or 9 says, it updates them in the same pull request.

---

## Article 7: Where things are

| What | Where |
| --- | --- |
| Names | `src/core/brand.ts` |
| Server entry point | `src/main.ts` (Fastify on `127.0.0.1:4317`) |
| Product types | `src/engine/producttypes/` (registry: `registry.ts`) |
| Catalog types (log sheets and forms) | Engines `src/engine/producttypes/logsheets.ts` and `forms.ts`; the types, one definition each, in `src/engine/producttypes/catalog/` (`food.ts`, `business.ts`, `health.ts`); product reference `docs/manual/C-product-reference/07-sheets-and-forms.md` |
| Student product types | `src/engine/producttypes/students.ts` (assignment tracker, timetable, reading log); built-in words in `src/engine/producttypes/library.ts` |
| Geometric pattern art | `src/engine/generation/patterns.ts` (8 pattern families), `src/engine/producttypes/patterns.ts` (the `geometric-pattern-art` type) |
| Mandala and other procedural art | `src/engine/generation/procedural.ts`; the mandala engine is `src/engine/generation/mandala/` (`motifs.ts` motif library, `symmetry.ts` symmetry engine, `compose.ts` rings, centre and border) |
| AI providers (10 text, 8 image) and pacing | `src/engine/generation/providers.ts`, `pacing.ts` |
| QA, packaging, listings, approval, publishing | `src/engine/qa/`, `packaging/`, `listing/`, `approval/`, `publishing/` |
| The list of marketplaces (one list; how to add one is in `docs/ARCHITECTURE.md` §5) | `src/core/marketplaces.ts`; adapters in `src/engine/publishing/adapters.ts` |
| Profit after fees (the "what you keep" line) | `src/engine/listing/profit.ts`; the fee numbers are in Settings → Marketplaces → fees (`src/config/settings.ts`) |
| Marketing kit (pins, pin copy, launch email, social captions) | `src/engine/packaging/marketing.ts`, written by `packaging/service.ts` as internal files |
| New editions (yearly refresh) | `src/engine/lifecycle/refresh.ts`, shown on the Production calendar and the product page |
| Hold for research | `src/engine/approval/holds.ts`, used by `approval/service.ts` and the Batch approval page |
| Clickable month tabs | `tabStrip` and `page(..., id)` in `src/engine/rendering/components.ts`, used by the dated types in `producttypes/dated.ts`; QA check `pdf_links` in `qa/service.ts` |
| Packs ("factory floor") | `src/engine/packing/` |
| Build a pack window, and going off to fix a product that blocks it | `web/src/pages/PackBuilder.tsx`, `web/src/packDraft.tsx` (the kept pack, the "fixing for your pack" bar, the trip back); the check is `checkBundleMembers` in `src/engine/bundling/service.ts`, served at `POST /api/bundles/check` |
| Opportunity sample previews | `src/engine/research/preview.ts` (stored under `research/previews/` in the asset folder) |
| Arcade engine and API | `src/engine/arcade/` (`service.ts` characters, `credits.ts` live credits and the earned-credit ledger, `workspace.ts` Task Workspace, `review.ts` QA Review and Bin, `packs.ts`, `leaderboards.ts`, `codex.ts` XP, `failsafe.ts`, `bmo.ts` B.M.O., `worlds.ts`, `suggest.ts` AI suggestions and TIDY MY NOTES, `drafts.ts` World Builder drafts, `ticker.ts` hub stats), `src/server/routes/arcade.ts` (`/api/arcade/...`) |
| Arcade screens | `web/src/arcade/` (`Arcade.tsx` cabinet and Hub, `Play.tsx` Task Workspace, QA Review, Bin, Packs, Leaderboards, Codex and B.M.O., `Worlds.tsx`, `Ai.tsx`, `Ticker.tsx`, `input.ts`, `arcade.css`) |
| Back-office screens | `web/src/pages/` |
| Settings schema | `src/config/settings.ts` |
| Hub mode and public access (the access-token sign-in, who counts as local) | `src/server/remote.ts`, used by `src/server/app.ts`; owner guide `docs/PUBLIC_ACCESS.md` |
| Database migrations | `src/db/migrations/` (001 to 021; 021 is the idea inbox; 008 is World Builder drafts, from pull request #13, 009 is rework marks, 010 is notes for the AI, from pull request #19, 013 is missions, 014 is tags on imports, 015 is the arcade play loop, from pull request #32, 016 is B.M.O. saved ideas, 017 is boxes on reject notes, 018 is the reason for dropping a refused note, 019 is mission reports, and 020 is the publishing upgrades: the structured brief, the license tier, holds for research and the never-expires mark) |
| Imports and their tags | `src/engine/references/service.ts` (`tagReferences`, `listTags`, `UNTAGGED`), `src/server/routes/references.ts`, `web/src/pages/Imports.tsx` |
| Master Publishing lock (locked by default) | `src/engine/publishing/lock.ts`; the banner is `web/src/lock.tsx` |
| License page in every PDF, and the license-currency check | `src/engine/packaging/licensePage.ts`, `src/engine/packaging/licenseCheck.ts` (QA check `license_current`) |
| Rolling backup, its folder and the look inside | `src/ops/backup.ts`, Settings → Backups (`settings.backups.folder`) |
| Arcade OPTIONS panel (test credits) | `web/src/arcade/Options.tsx` |
| Preview tabs and safe downloads | `web/src/previews.tsx` (`openPreview`, `downloadFile`); inline PDFs may be framed by the app's own pages (`src/server/routes/products.ts`, asset file route) |
| Themes and text size | `web/src/appearance.ts`, `settings.appearance`; theme blocks in `web/src/styles.css` and `web/src/arcade/arcade.css` |
| Idea inbox | `src/engine/ideas/service.ts` (job `structure_idea`), `src/server/routes/ideas.ts`, `web/src/ideas.tsx`; migration 021 |
| Product settings tabs, hints and pick-lists | `src/engine/producttypes/options.ts` (returned by `describeType`) |
| "In short" summaries in the Instructions pop-up | `web/src/pages/screenSummaries.ts` |
| The menu: start-screen buttons and the slim menu | `web/src/nav.tsx` (`NAV_GROUPS`, one list for both; `StartPanel` on the Dashboard, `Nav` on every page) |
| Settings tabs and which parts each holds | `TABS`, `PARTS` and `tabOf` in `web/src/pages/Settings.tsx` (old `?tab=` links still land on the right part) |
| Analytics charts | `web/src/charts.tsx` (hand-built SVG); weekly numbers from `weeklySeries` in `src/engine/analytics/service.ts` |
| Who made it (AI-made, App-made, Human-made, Reference) | `src/engine/provenance/origin.ts` (worked out from provenance, not stored); badge `web/src/madeBy.tsx` |
| Library sections per product type | `GET /api/products/sections` (`src/server/routes/products.ts`), `Sections` in `web/src/pages/Library.tsx` |
| Scheduler health, stuck-run repair, "What would it make?" | `reconcileStuckRuns`, `schedulerHealth` in `src/scheduler/scheduler.ts`; `GET /api/plans/:id/preview`, `GET /api/scheduler/health` |
| Plain-English help for QA checks and settings fields | `web/src/explain.ts` (a test keeps it in step with the code) |
| "What would I keep?" fee calculator | `GET /api/fees/estimate` (`src/server/routes/publishing.ts`), `FeeCalculator` in `web/src/pages/Settings.tsx` |
| License pop-up | `GET /api/license/text`, `web/src/license.tsx` |
| Rework workbench (one-click fixes; fixed by itself on approval) | `src/engine/approval/workbench.ts`; `Workbench` in `web/src/pages/Rework.tsx` |
| Holidays (19 regions, calculated or from published tables) | `src/engine/holidays/regions.ts` (sources listed at the top) |
| Design studio (live sample, generators, mix and remix) | `web/src/designStudio.ts`, `DesignTokensEditor` in `web/src/pages/Templates.tsx`; `POST /api/design-systems/preview` |
| Visual editor for a product's words | `web/src/contentEditor.tsx`; `src/engine/specification/editPreview.ts` (`POST /api/versions/:id/edit-preview`) |
| 2D pixel sprites (8-bit and 16-bit) and their Unity package | generator `src/engine/generation/sprites.ts`, PNG writer `png.ts`, pixel text format `pixels.ts`, poses `poses.ts`; type `src/engine/producttypes/sprites.ts`; `.meta` and `.unitypackage` `src/engine/packaging/unity.ts` |
| Sprite studio (edit pixels, redraw one, add poses, draw a pack) | `src/engine/sprites/studio.ts`, routes `src/server/routes/sprites.ts`; `web/src/spriteStudio.tsx`, `web/src/pixelEditor.tsx` |
| Your product types (the type builder) | recipe type `src/engine/producttypes/recipe.ts`, saving and preview `custom.ts`, table `custom_product_types` (migration 023); `web/src/typeBuilder.tsx` |
| 3D models shelf and model packs | `src/engine/models/inspect.ts` (reads .glb, .gltf, .obj, .fbx), `service.ts`; type `src/engine/producttypes/models.ts`; routes `src/server/routes/models.ts`; table `model_files` (migration 024); `web/src/modelShelf.tsx` on Imports |
| Picture from a web link (the guard on which addresses it will fetch) and PNG thumbnails (the cap on unpacking) | `src/engine/references/fetchImage.ts` (`privateAddress`, `guardedLookup`, `guardedFetch`), `src/storage/thumbnail.ts` (`decodePng`); tests `tests/fetch-image.test.ts`, `tests/thumbnail.test.ts` |
| Check the free AIs | `src/engine/generation/aiCheck.ts`, table `ai_checks` (migration 022); `FreeAiCheck` in `web/src/pages/Settings.tsx` |
| Gumroad update, read-back and lost-create recovery | `src/engine/publishing/gumroad.ts` (`updateProduct`, `listProducts`, `refreshGumroadListings`) |
| Tests | `tests/` (`npm test`) |
| Mac Dock app (`npm run make-mac-app`) | `src/ops/macApp.ts` (bundle and launcher), `src/ops/macIcon.ts` (GAGE icon), `scripts/make-mac-app.ts`; built into `dist-mac/` (not in git) |
| Security policy (how to report a problem privately) | `SECURITY.md` |
| Setup and daily use | `README.md`, `docs/GETTING_STARTED.md`, `docs/WINDOWS.md`, `docs/PUBLIC_ACCESS.md` (opening the app at `daf.promptpimps.com`) |
| Architecture and data model | `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md` |
| Arcade UX spec | `docs/ASSET_FOUNDRY_UX_SPEC.md` |
| Owner's operating manual (start here, every screen, every product type, lessons, reference) | `docs/manual/` (front door `docs/manual/README.md`; its own audit notes are in `docs/manual/_status/`) |
| Factory task log with evidence | `TASKS.md` |
| Factory plan from 2026-10-28 (mandala, geometric, ship path) | `docs/plans/2026-10-28-audit-mandala-geometric-ship.md` |

## Article 8: Current state

As of 2026-11-06: `main` after pull requests #12 (backup AI models), #13 (the Hub, the stats ticker, World Builder drafts, smarter AI help and the test-data cleanup), #15 (sample previews), #16 (the Mac Dock app), #18 (compact lists and Rework) and #19 (warning gate and notes for the AI), plus public access on branch `claude/public-access` (not merged yet).

**Working**
- Every product type except illustrated coloring produces offline with the built-in content library, with no AI key: QA, packaging, listings, batch approval and export packages. Two of them need their inputs first: imported coloring needs your pictures from Imports, and a bundle needs approved products to pack. Illustrated coloring needs an image provider for its pictures. The default backup chain includes Pollinations, which needs no key, but that has not been proven live (owner's correction, 2026-11-17).
- Imports of outside images and text. Readable product folder names.
- Pack carts and the bundle builder. Production plans, which run while the app is open.
- **Fix it from the pack window** (owner request, 2026-11-18). When Create pack is refused, the window shows one red box per product in the way, each saying why. Clicking a box opens that product where it is fixed (its Batch approval item, or its product page when it isn't in a batch). Everything in the pack window is kept in that browser tab, a bar on every back-office screen says what is being fixed, and the app checks every 3 seconds and goes back to the pack window by itself once that product is clear, then shows what is still in the way or that the pack is ready. It never creates the pack by itself. A product that is only fixed later (sent back for revision, regenerated) needs **Back to my pack now**. **Take it out of the pack** removes a blocked product. Checked in a browser from the product page's **Bundle with…**; tested in `tests/operations.test.ts`.
- Portable copy: `npm run portable`.
- Mac Dock app (2026-11-04): `npm run make-mac-app` makes `dist-mac/Asset Foundry.app`, a small app bundle and not Electron. One click starts the app if it isn't running and opens the arcade (`/arcade`, the owner's choice) in its own Chrome window. It records the full path of Node and of this folder when it is made, because the Dock doesn't load the Terminal's PATH, so it must be made again if either moves. If Node or the folder is missing, or the app doesn't start, it shows a Mac alert saying why and where the log is (`~/Library/Logs/Asset Foundry.log`). The icon is GAGE, the ninja, drawn from the arcade's own pixel art. It has been started the way the Dock starts it, but not yet double-clicked from Finder.
- HAPPY DAFFY milestone 1: the cabinet, the zero-credit lock, keyboard, WASD and controller input, and a motion switch.
- **The Hub** (owner's change, 2026-11-05; branch `claude/arcade-start-flow`).
  - Insert Coin, Start Gate, Title, Character Select and Worlds are one opening screen. It holds the character picker, the chosen character's worlds and a stats area (a ticker plus a STATS button). Opening `/arcade` to a world is now 1 click, down from 6.
  - A ◀ HUB button in the cabinet header returns to it from anywhere. The last character played is remembered on the computer.
  - Locked rules kept. Insert Coin is cabinet flair and never changes credits. At 0 credits ENTER WORLD is locked and the Hub says why; entering a world counts as the "start" (Art. 5.9), a reading the owner approved with the plan. The character picker, World Builder and STATS stay usable at 0.
  - The spec is amended to match (`docs/ASSET_FOUNDRY_UX_SPEC.md`, section A note, E1, E5, E7, milestone 1).
- **Stats ticker on the Hub** (2026-11-05).
  - Shows the stats the owner picks, in order, from a list of every stat the factory can report (47 today: Arcade, Production, AI, Listings per shop, and Sales per metric and source). EDIT TICKER changes the list, saved in Settings (`arcade.tickerStats`).
  - Anything about the outside world with nothing recorded shows NO DATA, never a made-up 0. Sales sources are never added together; estimates are labelled.
  - STATS opens the back-office Analytics page until an arcade stats page exists.
- **World Builder drafts** (2026-11-05).
  - What the AI writes (a whole world, or tidied notes) is stored as a draft, so leaving the page while the AI works loses nothing. Drafts are listed as writing, ready or failed, with REVIEW and DISCARD.
  - SAVE WORLD is still the only thing that creates a world, and a saved draft leaves the list. A draft still being written when the app stops is marked failed on the next start.
- **Smarter AI help in the World Builder** (2026-11-05).
  - BUILD ON WHAT I HAVE and SHOW ME UNEXPLORED GROUND sit beside SUGGEST WORLDS. They give the AI a summary built only from real rows: existing worlds, product types used and never used, idle characters, and recorded orders by source.
  - TIDY MY NOTES turns a brain dump into a fixed structure (goal, scope, milestones and tasks, must and must-not, done when), with anything unclear listed as questions for the owner. It is told not to add facts.
  - The owner sees the original beside the tidy version. The tidy text can be edited and handed to LET THE AI BUILD A WORLD.
- HAPPY DAFFY milestone 2a (pull request #10): Worlds the owner builds by hand. The World Builder creates worlds, milestones and tasks. Each task belongs to one character, has a task type (any product type except imports, or Custom), a difficulty and effort points the owner sets. The Worlds list shows only worlds where the chosen character has an open task (open, in progress or blocked), sorted by the fewest effort points left before the next milestone. A milestone completes by itself when all its tasks are complete and reopens if one is reopened. World Detail lists that character's open tasks.
- HAPPY DAFFY milestones 2b and 2c: AI suggestions and AI-written worlds in the World Builder. NEED AN IDEA? gives clickable world ideas and task ideas that fill the forms. LET THE AI BUILD A WORLD takes a goal, the number of milestones, tasks per milestone, a difficulty mix, optional product types and an optional character, then shows a review screen. Nothing is saved until the owner presses SAVE WORLD, and the owner can remove tasks and milestones first. The owner's rule (2026-11-03): this part is AI-first. With no working AI provider it says so, and it never uses the built-in content library. Totals, ordering, progress and validation stay rule-based. Only tested against a stand-in AI so far, because no real provider key has been tried.
  - **Sizing settings** (owner's pick, 2026-11-10). An optional **effort budget** turns the milestone and task counts into upper limits, and the AI aims for that many points in total. **Base effort guesses on how I sized my finished tasks** (on by default) shows the AI the owner's own effort numbers on finished tasks, grouped by task type and difficulty. The factory does not record how long a task really took, so this is the owner's estimate, not time spent. The review screen adds up the total effort and compares it with the budget. Tested against a stand-in AI only.
- Backup models at each AI text provider (2026-11-04). Every free-tier text provider has a list of backup models that it tries in order, on the same key, before the app moves on to the next provider. It moves to the next model when a model is retired or unknown, times out, has a server error or refuses. It does not when the key is rejected, the host can't be reached or the key is rate-limited, so backups don't spend more of a capped key. The owner's text setup: NVIDIA first, with Nemotron 3 Ultra (`nvidia/nemotron-3-ultra-550b-a55b`) and MiniMax (`minimaxai/minimax-m3.1-flash`) behind it. Groq is a late backup and never the first one. The old NVIDIA default, `meta/llama-3.1-70b-instruct`, was retired (HTTP 410). **First live success, 2026-11-05:** with the owner's real NVIDIA key, Nemotron 3 Ultra wrote a whole world in the World Builder in 76 seconds. MiniMax as the backup has not been seen answering live yet.
- Sample previews on Research & opportunities (2026-11-04). Each idea can get a picture of what it describes: the first two pages (the cover and the first inside page) of its product type, drawn offline with the idea's title, audience and theme and the built-in sample content. It's free and needs no AI key. Owner's choices: it is made only when the owner presses Make preview (in the opened idea) or Make sample previews (for the whole list), the list shows a small picture on each row, and an AI-drawn picture is a later addition. Every picture is labelled SAMPLE, and the idea's own extras (its differentiation) are not drawn. Previews are kept under `research/previews/` in the asset folder and marked out of date when the idea's title, type, audience or theme changes. Illustrated coloring ideas get no free sample, because their pages need an AI image provider.
- Compact output lists (2026-11-06): every page that lists output uses one shared compact list (`web/src/compact.tsx`) with slim rows, a box of fixed height, the real total and Load more. Pictures load only when Preview is pressed. Lists no longer stop silently at 100 to 300 items. Product library has Gallery (the last 5 types with approved work, 4 of each) and List. Production calendar shows things made today, this week and this month. New **Rework** screen: failed by the machine on top, rejected by you below, each sortable. An item leaves only when Mark fixed is pressed.
- Warning gate (2026-11-06): a version with open QA warnings (yellow flags) can't be approved until the owner ticks "I accept these warnings" in batch review. The note is optional and is kept in the audit log, not in the decision notes that feed prompts. Each warning has an optional "Help me with this" AI button, which only suggests a fix and needs an AI key. Packs, carts and bundles take **approved** products only. Products waiting in carts or the backlog that aren't approved get taken out, and come back once approved. The old `packing.feedOn` setting is ignored and hidden. Items approved before the gate that carry unaccepted warnings keep their approval, but they are held back from packing, bundling and export/publishing until accepted. Batch approval lists them at the top.
- Notes for the AI (2026-11-06): every review note is kept in one list on a new **Notes for the AI** screen. That covers reject, send back, regenerate, approve and accepted-warning notes, plus notes added with "Add note" on Rework. After every 10 new notes, or when "Read my notes now" is pressed, the AI reads them all and writes a list of repeat problems. That list goes into every AI prompt ahead of the 12 most recent notes. You can edit, pin, delete or add lessons; the AI only replaces its own unpinned ones. Reading needs an AI key. Migration 010.
- **Walkthrough guide** (owner request, 2026-11-06): `docs/guide/WALKTHROUGH.md` covers every back-office screen in sidebar order and the HAPPY DAFFY arcade (written in the game's voice), button by button, with a "Your day" routine up front and screenshots in `docs/guide/images/` taken from a test copy with sample data. When a screen changes, update its chapter in the same pull request.
- **Publishing upgrades** (owner's picks from the ChatGPT review, built together, 2026-11-17; migration 020). Items 1 to 8 of that review; item 9 (Notion, Kindle Direct Publishing, Shopify, translations) is deferred.
  - **Structured brief.** Three short optional answers per product (who it is for, the problem it solves, what makes it different; 200 characters each) go to the AI with the free-text Brief. A variation now keeps its source's brief (before this it did not).
  - **License tiers.** Each product is personal (the original), classroom or commercial. The download's license text and the listing's note follow it. The classroom and commercial wording is an unreviewed draft written by Claude; QA warns (`license_draft`) until the owner edits it in Settings → License text. What "commercial" lets a buyer do is the owner's call and the draft is only a guess at the usual meaning.
  - **Yearly refresh.** Approved dated products (monthly calendar, weekly planner, dated daily planner) whose dates end within 90 days (Settings → New editions) or have ended appear on the Production calendar, with **Make next edition** (dates moved on by exactly what they covered, in its own batch, once per product) and **Never expires**.
  - **Marketing kit.** Three Pinterest pins, pin copy, a launch email and social captions with a video script, built from the product's real contents with no AI and no claims about sales or reviews. They are internal files, never in the customer's download, so they don't change the fingerprint or any approval.
  - **Competitors by family.** Each watched shop can carry a family. The aim is 12 per family. A digest looks at 10 shops and rotates through the list, so the monthly search cap is not blown.
  - **Profit after fees.** Each listing shows what is kept per sale after the marketplace's own fees. The numbers are in Settings and were read from the marketplaces' pages on 2026-11-17. It leaves out advertising, tax, refunds and currency conversion, and shows "not available" for other currencies and marketplaces with no fee numbers.
  - **Hold for research.** A third outcome on Batch approval: park a finished item with a note. It is not a decision and not a rejection: no decision row is written, nothing is withdrawn and nothing is learned from it. Any real decision, or Release, ends it.
  - **Clickable month tabs.** An opt-in setting (`monthTabs`) on the three dated types. Each page carries month tabs that are links inside the PDF. QA counts the links in the finished PDF and fails the product if any is missing or lands nowhere. Not built: tablet paper sizes, claims about any particular app (Goodnotes and the like), and video files.
- **One marketplace list** (owner's pick, 2026-11-18, before adding more places to sell). The marketplaces live in one list, `src/core/marketplaces.ts`; settings, the scheduler, the routes, the seed rows, the stats ticker and the five screens with marketplace tick boxes (New product, Build a pack, Production calendar, Marketplace listings, Analytics import) all read it. A marketplace with no fee numbers of its own now shows "not available" instead of the generic shop's numbers. Gumroad's two switches (direct posting, posting on approval) are now properties of its adapter, so a future marketplace can have the same. Behaviour for Etsy, Gumroad and the generic shop is unchanged. No new marketplace was added: the owner names them next. Tested in `tests/marketplaces.test.ts`.
- **Walkthrough gaps closed** (owner request, 2026-11-10). The Dashboard's Integrations card and the sidebar name the AI provider that would actually answer and its own model, with "(backup for …)" when the chosen one has no key. Before this they always said "Anthropic" and "OpenAI" and showed the Anthropic model even with NVIDIA selected. A new **Settings → Arcade** tab sets the arcade's test credits (0 to 99) and has a Set to 0 button to try the zero-credit lock. The Etsy keys are still unused (see Article 9).
- **HAPPY DAFFY missions** (owner request, 2026-11-09): a MISSIONS tab in the arcade, and a **Missions** page in the back-office sidebar (owner: "both sides"), list one mission per walkthrough chapter (19 back-office chapters plus Part 2, the arcade). INSTRUCTIONS opens that chapter as a text popup read straight from `docs/guide/WALKTHROUGH.md`, so the instructions are written once and the screen doesn't have to load. This reverses the 2026-11-06 "written guide only, no in-app help panel" call, with the owner's go-ahead. GO opens the screen; MARK DONE and UNDO keep a done mark per mission (migration 012). Every back-office screen also has a **? Instructions** button that opens its own guide chapter in the same pop-up (owner, 2026-11-09). Missions earn no XP, because the XP rules aren't decided. Mission #1, student product types, was LOCKED until those types were built; since 2026-11-10 they exist, its INSTRUCTIONS are guide chapter 19, and it still has to be earned by clearing the Product library and Templates missions (owner's choice).
- **Mission reports and the Brief mission** (owner, 2026-11-10): some missions are cleared by a **report**, not MARK DONE. You make something, pick the product and write how it came out (15 to 1000 characters). Nothing is auto-detected; the only checks are that the product exists and fits (the right type for a part, a Brief for the Brief mission). Each report is also filed as a note for the AI on that product, so it reaches Notes for the AI (owner: yes). Only report missions need a report for now (owner). The new **Presets and the Brief box** mission (guide chapter 20) sits right after Product library and is cleared this way. Multi-part missions (one report per part, each part tied to a product type and optionally a preset, with a TRY IT link that opens New product with that preset filled in) are used by five **shelf missions** (owner, 2026-11-13 build of the 2026-11-10 answers: one mission per shelf; presets added for cleaning schedule, home inventory, guided journal and invoice, and any part can still be made from scratch; coloring and activities get a shelf too): trackers & lists, calendars & planners, goal & journal sheets, money sheets, coloring & activities. Each part is one kind of product. Illustrated coloring needs an image key. UNDO clears a mission's reports but keeps its notes for the AI. Migration 019.
- **Public access** (owner request, 2026-11-06; not merged yet). The app can be opened at `https://daf.promptpimps.com` through a Cloudflare Tunnel (`cloudflared` on the Mac, forwarding to `127.0.0.1:4317`). The owner's steps are in `docs/PUBLIC_ACCESS.md`.
  - The tunnel connects from the Mac itself, so the app no longer trusts the connection's address alone. A request counts as local only when it comes from this computer, carries no `CF-Connecting-IP` or `X-Forwarded-For` header, and isn't addressed to a public address. Everything else needs the access token, and only works while hub mode is on with a token made.
  - Public addresses are listed in Settings → System (**Public web address**, saved as `remote.publicHosts`, empty by default). `https://` writes are accepted only from a listed address. The sign-in cookie is marked Secure when the visit came over https.
  - The wrong-token brake counts each visitor by `CF-Connecting-IP`, never the tunnel's 127.0.0.1. Those headers are only believed when the tunnel is on the Mac, so a home-network computer can't make them up to dodge the brake. A new access token still can only be made on the Mac, never through the tunnel.
  - A new tick box, **Only through the web address**, sets `remote.bindAddress` to `127.0.0.1` so the home-network door stays shut while the tunnel works.
  - The guide recommends Cloudflare Access (an emailed one-time code, the owner's email only) as a second lock. It rules out cloudflared's `httpHostHeader` trick.
- **Tags on imports** (owner request, 2026-11-09): incoming pictures and text sort into groups of like things with tags. One item can carry up to 12 tags, so a font picture can be both **fonts** and **art** (owner's choice: tags, not one folder each). Tags are typed or clicked on Imports before dropping, and go on every item dropped. Dropping a picture already in the library adds the tags to the existing copy. The library has a groups row (All, To sort, one per tag), Tick all shown, and a box to add or remove tags on everything ticked. Pictures dropped elsewhere in the app arrive untagged under To sort. Sorting is by hand for now. The owner picked AI sorting, but today's AI reads text only and can't see the pictures, so AI suggestions wait for a picture-reading model. One is now wired up for boxes on reject notes (below), but not yet for tags. Migration 014.
- Parked, not to be forgotten: AI tag suggestions on imports, once an AI model can look at pictures (owner's choice, 2026-11-09).
- **Boxes on reject notes** (owner's back-burner item, built 2026-11-10). In Batch approval, the Reject, Return for revision and Regenerate boxes have **Draw a box on a page**: drag up to 6 boxes on the page previews as a direct visual reference. The server cuts the boxed area out of the preview itself and keeps the cut-out and an outlined copy of the page under `review-boxes/` in the asset folder (migration 017).
  - Owner's rule (2026-11-10): a box counts as saying **which part** is wrong, so the words only need to say **what** is wrong ("too blurry" plus a box passes; "bad" plus a box doesn't). Without a box the rule is unchanged.
  - A **picture-reading AI** (Settings → Generation → Vision) writes down what it sees in each box. That text goes into the next version's revision notes and the learning brief. Owner's pick: NVIDIA with `meta/llama-3.2-90b-vision-instruct`. It is on NVIDIA's model list and documented as taking pictures, but whether a free key covers it, and the picture format it wants, were not confirmed. It has not run live yet: use **Test picture-reading AI** in Settings.
  - When the picture-reading AI isn't ready or fails, the box is kept with its page and place and tried again every minute. A refused note leaves no boxes behind.
  - Shown under the decision in Batch approval and on Rework. Tested in `tests/review-boxes.test.ts`.
- **Cleanup of old test data** (owner request, 2026-11-05).
  - `npm run clean-verification` lists folders inside `verification-output/` (the throwaway copies used for browser checks) that have not changed for 7 days. `-- --apply` removes them. This is the same pattern as `tidy-folders`, chosen by the owner.
  - It never removes `verification-output/` itself, loose files or links, and never touches anything outside it, `data/` above all. It skips any folder a running copy of the app is using, and checks again just before deleting.
  - The app runs it once a week while open. Turn that off in Settings → Scheduler → `cleanVerificationWeekly`. The last run is noted in `verification-output/.last-cleanup`.
- **HAPPY DAFFY milestones 3 to 9 and B.M.O.** (owner's go-ahead, 2026-11-10: "finish the rest of that list"; every open spec question answered with the spec's own recommendation). Migration 015.
  - **Task Workspace** (OPEN TASK). A product-type task makes its asset through the factory's own pipeline and keeps it linked to the task and world. A custom task is moved along by hand. Approving the asset, here or in the back office, completes the task.
  - **QA Review.** The checklist is the factory's own QA checks. APPROVE and REJECT go through the same approval as batch review. A rejection needs 2+ sentences and passes the AI reason check; every 5 qualifying rejections earn +1 credit. DELETE goes to the Bin or, after typing DELETE, is permanent; it never counts as a rejection or earns credits. The Bin restores. Every decision is recorded with how long it took.
  - **Packs.** The factory floor's carts and bundles. FINALIZE PACK (ready-to-sell packs only, can't be undone) puts a pack in the pool. A pack qualifies at 15+ items. The pack bonus amount is TBD, so none is paid until it is set.
  - **Credits.** N is the AI calls left today at the provider with the least room, from the daily limits in Settings → Generation → pacing and the call log. A provider resting after a rate limit counts as 0. Providers with no daily limit can't be counted. When no provider has a limit the meter shows the Settings test number, still labelled TEST. Earned credits are a separate number and never add to N. At N = 0 no new AI work starts; work already made is kept.
  - **Codex.** XP per character for finishing world tasks (by difficulty), clearing a mission while playing (a tab learned) and four cross-tab links. Every XP amount starts blank (Settings → arcade → xp); events are recorded either way. EYE, CRAFT, TASTE and PATIENCE stay blank (item G).
  - **Leaderboards.** FINISHED (QA'd + finalized + in the pool), REJECTED WELL (qualifying rejections, counted per character), one board per product type, and LAST 3 SHIPPED. The Hub's hi-score banner shows real finished packs.
  - **Laziness failsafe.** Weighted signals (approval streak, fast review, empty note, copied reason) and four cumulative stages (shuffled queue, swapped buttons, name one thing wrong, 5-second approve hold). Every weight and threshold starts blank, so it is off until the owner sets them. It never changes an asset and never scolds.
  - **B.M.O.** Chat that answers from real rows only and can propose up to three actions (make a world, add a task, start a product). Nothing runs until the owner presses YES on that card. **SAVE FOR LATER** (owner request, 2026-11-10; migration 016) keeps a suggestion on a SAVED IDEAS list that survives restarts, with DO IT (runs it once) and DISCARD. Only a suggestion B.M.O. actually made can be saved. Needs a working AI provider; the chat itself is not saved.
  - Tested in `tests/arcade-play.test.ts` with the real pipeline and a stand-in AI for reason checks and B.M.O. **Not yet tried live** with the owner's NVIDIA key.
- **Mandala engine** (2026-10-28 plan, Workstream A; built 2026-11-10). Mandala pages are drawn by a new engine, `procedural-mandala@2`:
  - 14 motifs (petal, trefoil, arch, teardrop, diamond, chevron, fan, scale, dot cluster, ring shell, sunburst, lattice, rope, wheat). Each ring repeats one motif around the centre; most motifs are drawn as a half and mirrored, so designs have true mirror symmetry.
  - New settings: **detail** (simple, medium, detailed, intricate: 3, 5, 7 or 10 rings, with sub-rings, centres and borders getting richer as detail goes up), **symmetry** (auto, or 6, 8, 10, 12, 16, 18, 20 or 24) and **motif set** (classic, botanical, geometric, celestial). Older products made with the old `complexity` setting still open and remake; it is read as `detail`. A remade older product gets new designs, because the same seed now draws a different picture.
  - Each repeated shape is stored once in the SVG and reused, so even an intricate design stays under about 40 KB (the largest of 600 test designs was 38 KB).
  - Lines are thickened when needed so none prints under 0.2 mm on the chosen paper. New QA checks: everything inside the drawing box, minimum line width, density (warning: over 20,000 path segments or rings under 2 mm), and clean black-on-white line art with no missing shapes. These limits are starting values, not yet checked against real prints.
  - Tested in `tests/mandala.test.ts`.
- **Try it first** (owner request, 2026-11-12; not merged yet). New product shows a **SAMPLE** panel under the settings. For mandalas, patterns and mazes it draws the first 6 designs from the form's settings and redraws when a setting changes; Different designs changes the seed, and Create keeps that seed, so the product gets exactly the designs previewed (`tests/sample.test.ts`). Show the first pages draws the cover and first inside page for any offline kind, with the built-in words (an AI may word the real product differently). Kinds drawn by an AI image provider get no free sample. Nothing is stored. Code: `src/engine/specification/sample.ts`, `POST /api/products/sample`, `web/src/pages/SamplePanel.tsx`.
- **Compare with one of my pictures** (same date). For mandalas, a picture from Imports can be shown beside the sample and **read**: how many times it repeats around its centre and a rough detail level, which fill the engine's `symmetry` and `detail` settings on request. The engine draws its own shapes, so the picture is never copied, and the motif set is never guessed. Measured on the app's own mandalas: repeat count right 94 of 96 times, detail right 68% of the time and within one level 99% (`src/engine/references/mandalaMatch.ts`, `tests/mandala-match.test.ts`). Not yet checked against the owner's real pictures. Nothing is tagged, changed or stored by reading.
- **Catalog expansion, first three families** (owner's plan, 2026-11-18). Two drawing engines make many product types: **log sheets** (fixed columns and row labels, as many writable rows as fit the paper, a matching XLSX and CSV) and **forms** (fill-in fields, writing boxes, checklists, questions and small grids, with repeating pages set by Copies). Each definition is its own product type with its own id, category, price and design. 29 types: 9 in a new **Food & Cooking** category, 13 small-business types in Finance & Business, and 7 in a new **Health & Fitness** category. All build offline with plain built-in words; with an AI key the AI only rewrites the cover line, intro, tips and the words of checklists and questions, in the same number. The kitchen conversion chart's numbers come from the US unit definitions, rounded, and the AI never changes them. Six presets in three new Quick start groups (Kitchen, Small business, Health and fitness), and Quick start now has group chips so the list stays short. Tested in `tests/producttypes.test.ts`, `tests/qa.test.ts`, `tests/presets-brief.test.ts` and `tests/catalog.test.ts`. Not yet printed on paper, and the AI wording not tried with a real key. The other families in the plan come next (TASKS.md).
- **Student product types** (build list B1, owner 2026-11-09; built 2026-11-10). Three new types in a new **School & Study** category. The AI writes their words when a key works; otherwise the built-in content library does, so they work offline. Times, numbering and page fit are always worked out by the app.
  - **Assignment tracker** (`assignment-tracker`): a My subjects page with tips, then log pages (subject, assignment, set, due, done, grade). One running list, or a page per subject. Rows that would be too small to write in on the chosen paper are dropped, with a QA warning. Subjects you list are kept, with a warning if the printed ones differ.
  - **Class timetable** (`timetable`): a week grid for 5, 6 or 7 days, with period times worked out from the start time, period length, breaks and lunch, a subjects key with teacher and room, and a notes box. One week, or Week A and B. QA checks the times are in order, don't overlap and end before midnight, and that every row fits; when the key doesn't fit under the grid it gets its own page.
  - **Reading log** (`reading-log`): a numbered book list with an optional goal, a reading challenge by kind of book, monthly reading-minutes pages and book review pages. Kids audiences get kids' kinds of book and simpler questions. QA checks every book is numbered once.
  - Default prices: assignment tracker 349, timetable 299, reading log 349 cents (like the habit tracker and to-do list); change them in Settings → Marketplaces. Five presets in the Students group.
  - Tested in `tests/students.test.ts` (12 layouts across letter, A4, A5, landscape, kids and large-print designs, with no layout faults) and through the whole pipeline in `tests/new-types-pipeline.test.ts`. Not yet printed on paper.
- **Geometric pattern art** (2026-10-28 plan, Workstream B; built 2026-11-10). A new product type, `geometric-pattern-art`, in a new **Geometric Patterns** category, drawn by the app with no AI (`procedural-pattern@1`).
  - One type with a **family** setting (D2): tessellate, girih (star and cross), op art, Truchet, guilloche, fractal, lace and herringbone, each with 2 to 4 variants. A pack deals out every variant of its family in turn.
  - A **mode** setting (D1): **coloring** makes black line art with a page title, for coloring books; **print** makes wall art filled with the design system's colors, the picture alone on the page, with an optional **invert** (light lines on a dark ground). **Density** is light, medium or dense.
  - QA follows the mode: every page is a complete SVG clipped to its box, lines at least 0.2 mm, density (warning: too many shapes, or coloring cells under 2.5 mm), black on white only for coloring, and lines at least 3:1 against the ground for print. Limits are starting values, not yet checked against real prints.
  - Default price 399 cents, like mandalas; change it in Settings → Marketplaces. A type with no saved price now uses its built-in default instead of a flat 499.
  - Two presets: Geometric coloring book and Geometric wall art prints.
  - Tested in `tests/patterns.test.ts` and, through the whole pipeline to a QA-passed PDF, in `tests/new-types-pipeline.test.ts`.
- **Test-browser isolation** (2026-10-28 plan, C1; built 2026-11-10). Every Chrome the app or a test run starts gets its own empty profile folder in the temp folder, named `daf-chrome-<process id>-…`, and the folder is removed when that Chrome closes or the process exits. So `npm test` can run while the app is open without the two sharing a profile. They still share the processor and disk, so tests are slower while the app renders. Puppeteer already gave each launch a temporary profile before this change; the app now makes and removes the folder itself, so the separation no longer depends on the library's default. Tested in `tests/renderer-isolation.test.ts`.
- Tests: 237 tests, 237 pass, 0 skipped, 0 fail (branch `claude/import-tags`: `main` plus tags on imports, so migrations run 001 to 016 with no gap; run on the Mac, 2026-11-10).
  - Branch `claude/project-thread-0ypv1z` (boxes on reject notes, migration 017), run in a Linux cloud session on 2026-11-10: 245 tests, 240 pass, 2 skipped, 3 fail. The 3 are the macOS app-launcher tests, which fail the same way on `main` there because they need a Mac. Not yet run on the Mac.

- **Stage 1 of the owner's 2026-12-05 list** (branch `claude/stage-1-safety-quick-wins`; plan in the owner's 43-item list).
  - **Publishing lock** (item 26): one master switch, `marketplaces.publishingEnabled`, **locked by default**. While locked, nothing is posted, no export package is made, auto-publish after approval does nothing and the Gumroad sales pull is skipped. A banner on Publishing, Marketplace listings and Settings (Marketplaces, Integrations) shows it with an Unlock button that asks first. Recording a publication made by hand is bookkeeping and stays allowed.
  - **Sharp arcade text** (item 2): the glow on letters, the scrolling scanlines, the glare and the screen flicker are gone. Hard drop shadows on the title stay. Spec G1 (always dark) is unchanged.
  - **Longer AI answers** (item 4): the default limit is 32000 (was 16000). Calls that ask for 3000 or more (worlds, listings, research, journals, the digest) now get at least the setting; short answers keep their small limits.
  - **Finished missions are archived** (item 7): a done mission leaves the list for a collapsed Archive, with only Restore. No database change.
  - **No arcade tab in Settings** (item 18): the TEST credits number moved to an OPTIONS button on the cabinet. The spec's XP, pack bonus and failsafe values still have no screen; the arcade now says so instead of pointing at Settings.
  - **Logs as pop-ups** (item 15): the application log and the audit trail are two buttons on Settings → System.
  - **License in every package** (item 22): every PDF ends with a license and how-to-use page, and the ZIP keeps LICENSE.txt and HOW-TO-USE.txt. A hard release check, `license_current`, fails a product whose license in LICENSE.txt, the ZIP or the PDF no longer matches Settings → License text. Such products show as "needs repackaging with correct license" on their page and on the License text tab, with Repackage and Repackage all. Repackaging changes the files, so they need approving again. The year printed is the year packaged, so a new year alone marks nothing stale.
  - **Rolling backup** (items 16 and 17): one backup, updated in place (database copied whole and checked; files copied only when new or changed, removed when the app no longer has them; the previous database copy kept beside it). Settings → Backups chooses its folder (a cloud-synced folder gives an off-computer copy), shows what is inside any backup, and can delete the old full copies. SQLite stays: the database is 6.5 MB; the space is product images.
  - Tests: `tests/publishing-lock.test.ts`, `tests/license-package.test.ts`, `tests/backup-rolling.test.ts`. Chrome cannot start inside Claude's command sandbox, so tests that render are run outside it.

- **Stage 2 of the owner's 2026-12-05 list** (branch `claude/stage-2-foundations`).
  - **Preview tabs** (items 1, 37, 40): every picture, PDF and file link opens as a tab in an in-app preview dock (minimise, close, Download); nothing opens a new window. Inline PDFs may be framed by the app's own pages only (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`); downloads and every other file keep the sandbox. Found on the owner's Mac: clicking a PDF had been downloading it (Chrome's PDF viewer could not run), and a second download from the same page was held behind a prompt the app window hides. Download now fetches the file and says "Saved to your Downloads folder as …" or the real error; Export package no longer starts an automatic download.
  - **Themes and text size** (items 3, 11): back office Match my computer, Dark, Light, High contrast, Warm paper; arcade Classic neon, Clean (readable font everywhere), High contrast, Synthwave, all dark. Text size Normal, Large, Extra large for each side; Normal is a step up from before. Settings → General and the arcade's OPTIONS.
  - **General tab** (item 32): Appearance, Shop, New product defaults, Behavior (rows per list) and Master switches: the Publishing lock and **Pause AI** (`general.aiPaused`), which makes products from the built-in library, runs no image AI, marks the picture-reading AI not ready and makes AI-only features say AI is paused.
  - **Shorter descriptions** (item 10): one line under each page title; each Instructions pop-up opens with an "In short" of three or four lines, the full chapter one click below.
  - **Idea inbox** (item 14, migration 021): 💡 Idea on the Dashboard and Product library saves an idea at once; a background job makes it into a product with the type the owner picked or one an AI picks, or leaves it as "Needs a type" with no AI. New product no longer waits on its variations. Production jobs shows each waiting step's place in line.
  - **Product settings** (item 5): only the chosen type's settings, on tabs by what they change, each with a hint; pick-lists for cleaning rooms, inventory rooms, word-search and to-do topics (the rooms and the word-search topic never showed on the form before); five more cleaning rooms, eleven more inventory rooms and five more word-search topics.
  - **Spelling fix found on the way:** the new travel topic had ROADTRIP, which the Mac dictionary doesn't know, so about 1 word search in 14 got a yellow spelling flag and could not be approved without accepting it. Now VOYAGE, and postcard, paperwork, outgrown, bodysuit, fridge, sleepwear, sunscreen and toothpaste are known words (five were already in the checklists). A test runs every built-in list through the spelling check.
- **Stage 3 of the owner's 2026-12-05 list** (branch `claude/stage-3-navigation`).
  - **Start screen and slim menu** (item 6): the Dashboard opens with every screen as a big button in five groups (Make, Review, Sell, Learn, Settings), each with a one-line hint and its live count. The sidebar is a slim icon menu in the same groups; the arrow at its top shows the names (remembered on the computer). The AI model name moved onto the start screen, where it wraps instead of being cut off.
  - **Settings in 8 tabs, not 16** (items 11, 20): General; AI (providers and Generation); Integrations; Making (Rendering, Packing, Scheduler); Quality & rules (QA, Scoring, Compliance); Selling (Marketplaces and fees, License text, New editions, Analytics suggestions); Backups; System. Each part keeps its own Save. Old links such as `?tab=qa` open the new tab and scroll to the part; every "Settings → ..." message in the app and the docs names the new path.
  - **Analytics charts** (item 19): the last 12 weeks, Monday to Sunday: products made, approved and rejected per week; QA failure rate per product type; orders and revenue per week with one line per sales source (never added together; estimates dashed). Every chart has a hover read-out and a "Show as a table" view. Colours are the validated reference palette, stepped for light and dark themes.
- **Stage 4 of the owner's 2026-12-05 list** (branch `claude/stage-4-pages`).
  - **Library sections and who made it** (items 8, 12): a chip per product type with its count (types with nothing yet behind "+ N more"); every product is AI-made, App-made or Human-made, worked out from provenance (any AI wins, as in the Etsy disclosure; edits keep the original maker); a "Made by" filter. Imports items carry Reference.
  - **Research, Factory floor and the scheduler in plain words** (items 13, 24, 25): Research has a three-step how-to and plain verdicts (Worth making, Weak idea, Needs more evidence, Blocked). The Factory floor says "packs in progress", "waiting to be packed" and "still being made", with a four-step "how it works". A plan run whose production job died is closed as failed with the reason, so Run now is never blocked; the calendar shows whether the scheduler is on, its last check and any sleep gap; "What would it make?" shows the next run's picks without making anything.
  - **Plain-English help** (items 27, 28): "What would I keep?" on Settings → Selling (what each marketplace takes from a sale, and what is not included); every QA check has a plain name, effect and fix; rendering, QA, packing and fee fields each have a hint.
  - **Answers in the app** (items 21, 23, 33 to 36): the license a buyer gets opens in a pop-up from the product page, New product and Settings; New editions explains itself even when nothing is due; Analytics explains recommendations; Publishing explains Export package, Publish directly (and every reason it is greyed out) and Record publication.
  - **Rework workbench** (item 39): Fix it shows the pages beside your notes with Regenerate (with the notes, or fresh), Edit the words, Change design, Make a variation and Discard. Approving a newer version marks the older ones fixed by itself.
  - **Visual editor** (item 38): the words as a form, the pages redrawn from the edits, red marks on fields the type doesn't allow, a warning for text that would be cut off; Save as new version or Save as a variation.
  - **Design studio and Template guide** (items 42, 43): a live sample page while editing a design; colours from one colour (five moods) or from a picture (read in the browser, never uploaded); font pairs; mix two designs; remix. Generated colours always read on paper. A "Start here" guide explains the four building blocks.
  - **Holidays** (item 41): 19 regions to mix (13 countries, US observances, Western and Orthodox Christian, Jewish, Lunar New Year, Diwali) on monthly calendars, and now on weekly and daily planners too. Every date is calculated or from a published table for the years it covers; Islamic holidays are not printed (moon sighting) and the form says so. Old products load unchanged.
- **Stage 5 of the owner's 2026-12-05 list** (branch `claude/stage-5-builds`).
  - **2D pixel sprites with a Unity package** (item 9): packs of 4 to 16 original sprites (creatures, spaceships, potions, robots, gems, or a mix) in two styles the owner asked for on 2026-12-06: **8-bit** (16 × 16, exactly 3 colours from one shared 30-colour palette of our own) and **16-bit** (32 × 32, rounded and shaded, up to 15 colours). Each pack ships transparent PNGs, a sprite sheet, any animation strips, Unity `.meta` files (point filtering, no compression, sheets already sliced), a `.unitypackage` and a PDF contact sheet. No AI: same seed, same sprites.
  - **Sprite studio** (item 9, owner 2026-12-06: "edit or make custom brand new ones"): Edit pixels (pencil, eraser, fill, picker, mirror, flip, nudge, undo), Redraw this one, Add poses (idle, walk, jump, hurt, attack, made from the sprite's own pixels and colours; side and back views are drawn by hand), Draw a new sprite, and Draw a sprite pack from blank grids (Human-made). Every change is a new version, drawn, checked and approved.
  - **Your product types** (item 9): a builder on Templates → Product types. A type is a list of page blocks (lined, checklist, table, journal prompts, dot grid, square grid) with headings and page counts, previewed live. Saved types are offered in New product; each product keeps its own copy, so changing a type only affects later products. The app never makes these types on its own.
    - **Colours per sprite** (owner, 2026-12-06: "i should be able to use more than 3 colors"): a pack setting, 3 to 15, empty meaning 8 for 8-bit and 15 for 16-bit. It is a QA warning, never a block. The app still draws its own 8-bit sprites in 3 colours from one palette row; the limit is the room the owner has when editing.
- **3D model packs** (item 9, stage 6): Imports → 3D models takes .glb, .gltf, .obj or .fbx (up to 15 MB each), reads each for what is inside (triangles, vertices, materials, animations, size; FBX only its version) and refuses a file that is cut short, empty or points at separate files. A picture made in the owner's own 3D tool can go with each. A pack ships the files byte for byte, a Unity package, and a PDF contact sheet of facts read from the files. The app never draws or converts 3D. Packs of the owner's own files count as Human-made.
- **CodeQL review and two security fixes** (2026-12-06). The red CodeQL check on `main` is a GitHub billing lock, not a code problem: GitHub's own message is "The job was not started because your account is locked due to a billing issue". The last scan that ran was 2026-11-23, so nothing written since has been scanned until the owner clears the lock in GitHub → Settings → Billing and plans. Its 18 open alerts were read against the code. Two were real and are fixed here, with tests that fail on the old code:
  - **Picture from a web link.** The check that stops the app fetching from this computer or a private network missed IPv4 written inside IPv6 (`[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]`). It now reads every IPv6 form, and the connection itself is checked again at the moment it is made, so a name that changes its answer between the check and the connection is refused.
  - **PNG thumbnails.** A small PNG that unpacks to far more than its picture size says is now refused instead of filling memory.
  - **Left alone, by decision:** hub mode on the home network sends its sign-in cookie over plain HTTP, because HTTP cannot carry a Secure cookie. It is opt-in; use the web address and "Only through the web address" instead. The nine "missing rate limiting" alerts are routes on `127.0.0.1` for one person. The sign-in route's `rateLimit` setting in `remote.ts` does nothing, because no rate-limit plugin is installed; the wrong-token counter is the real brake. Five alerts (reflected XSS in settings, DOM XSS on the product page, two slow-pattern warnings, one escaping warning) were checked and judged false alarms.
- **Check the free AIs** (items 30, 31): Settings → AI makes one real call to each free image AI and picture-reading model and keeps when each last worked. The first live run (2026-12-06, the owner's keys) found NVIDIA had retired the chosen picture reader (`meta/llama-3.2-90b-vision-instruct`, HTTP 410); `nvidia/nemotron-3.5-super-vl-120b-a12b` passed and is now the default. Pollinations works without a key but marks its pictures; Hugging Face pictures now need prepaid credits.
  - **Gumroad** (item 29): every product is created as a draft (Gumroad's own CLI shows a create publishes at once otherwise, so "create as a draft" used to publish anyway), then enabled only if Publish immediately is on. Changes to words, price and tags can be sent later; Check listings on Gumroad reads back live, draft or deleted. Reading the owner's account was checked live on 2026-12-06.

**Built but not proven live**
- The Unity files (sprite `.meta` and `.unitypackage`, model `.unitypackage`) follow Unity's published formats and are checked by reading them back, but have not been opened in Unity.
- AI providers, as of the live check on 2026-12-06 (Settings → AI → Check the free AIs repeats it):
  - Working: NVIDIA text (since 2026-11-05); NVIDIA `nvidia/nemotron-3.5-super-vl-120b-a12b` reading pictures; Pollinations pictures, which carry its mark without a key.
  - No key saved in the app: Gemini and Together (Together is the chosen first image AI, so pictures fall back).
  - The saved OpenRouter key is not an OpenRouter key (they start `sk-or-`).
  - Hugging Face: pictures need prepaid credits. OpenAI images: out of credits (2026-11-04).
- The owner's saved picture reader is still the retired NVIDIA model until they press Use this one in Settings → AI.
- Untested live: the rest of the providers, and the new TIDY MY NOTES and suggestion modes, which have only run against a stand-in AI.
- Gumroad direct posting (checked live 2026-12-06 with a hidden "DAF TEST - do not buy" draft that was deleted at once: file upload, create as a draft, find by title, update and delete all worked; switching a product live and matching real sales were not tried), the research digest email, Windows, hub mode and public access at `daf.promptpimps.com` have also never had a live run. Public access needs the owner's DNS move and Cloudflare set-up first.

**Data**
- The Mac's `data/daf.sqlite` was replaced by an empty database on 2026-10-29, so product records were lost. The product folders survived.
- `npm run restore-products` was added on 2026-11-01 to re-register them. Running it on the Mac had not been confirmed as of 2026-11-03, and neither had `npm run tidy-folders`.
- `data/` has no backup off the Mac until a cloud-synced folder is chosen in Settings → Backups (the rolling backup goes there).

**Not built yet**
- HAPPY DAFFY milestone 10: an arcade module for the sprites (the factory side, 8-bit and 16-bit packs with Unity files, is built in stage 5).
- 3D beyond packaging: the app does not draw, convert or preview 3D; the owner supplies a picture from their own tool (decided 2026-12-05). Unity import of the model packs and sprite packs has not been tried in Unity itself.
- A coding agent behind GAGE (item F).

## Article 9: What comes next, and what's undecided

**Next, in order**
0. **The 2026-12-05 list** (stages 1 to 5, pull requests #62 to #66): merge in order. Then in Settings → AI press **Check them now** and **Use this one** on the NVIDIA Nemotron picture reader; paste the Gemini and Together keys (Together is the first image AI); replace the OpenRouter key. The hidden Gumroad test draft was run on 2026-12-06 and passed. Still open from the list: the backup folder, and Cmd+Q on the app's Chrome so its cache can be cleared.
1. **On the Mac:** `git pull`, `npm ci`, `npm run backup`, then `npm run restore-products` (dry run), then `-- --apply`. Then try `/arcade`. To get the Dock app, run `npm run make-mac-app`, drag `dist-mac/Asset Foundry.app` into Applications and keep it in the Dock.
2. **Public access, if wanted** (owner request, 2026-11-06). After the pull request is reviewed and merged, follow `docs/PUBLIC_ACCESS.md`: move `promptpimps.com` DNS to Cloudflare (copying every IONOS record first), add the Cloudflare Access lock, enter `daf.promptpimps.com` in Settings → System, then start `cloudflared`. Try it from a phone on mobile data. The Mac must be awake with the app running.
3. **Try the new AI help with the real NVIDIA key.** LET THE AI BUILD A WORLD already worked live on 2026-11-05. Still to try live:
   - TIDY MY NOTES, BUILD ON WHAT I HAVE and SHOW ME UNEXPLORED GROUND.
   - Starting a world, leaving the page and finding the draft waiting.
   - Re-running the `prepare_listings` jobs that failed on 2026-11-04.
3. **A guide in each area** (owner request, 2026-11-05). A HOW THIS WORKS button on each arcade area opens a short guide for just that screen, describing only what exists (Art. 5.2). The owner reviews the wording. Order: Hub, World Detail, World Builder (including the AI parts).
4. **Play HAPPY DAFFY milestones 3 to 9 with real data**, then set the values the spec leaves open (Settings → arcade: XP amounts, pack bonus, low-credit warning, failsafe weights and thresholds) and the daily limit for NVIDIA under pacing if the credit meter should go live.
5. **Try the factory upgrades on paper:** print a sample of each student type, a few geometric pattern pages in each mode, and a few mandala pages at each detail level on A5 and letter, and tune the mandala print limits if the lines or rings look wrong.
6. **AI-drawn opportunity pictures** (the owner's "later" choice, 2026-11-04): a Draw with AI button beside the free sample preview, once an image provider key works. It costs credits per idea and must be labelled as an AI impression, not the product.
7. **Catalog expansion, continued** (owner's plan, 2026-11-18; TASKS.md). Next the remaining families (weddings and events, travel, pets, gardening, career, holidays, creative and hobby, more education and kids kinds), then a read-only inventory of the owner's existing prompts before any prompt-pack product. The owner names which marketplaces to add; each needs its fee numbers read from its own pages. Print a few of the new log sheets and forms on paper.

**Undecided**
- **A.** Answered 2026-11-03 and built: both. The owner builds from scratch, and the AI suggests and writes worlds. Sizing settings added 2026-11-10: an effort budget, and effort guesses based on the owner's own numbers on finished tasks. Open: whether to also record an "actual points" figure when a task is finished.
- **B.** Answered 2026-11-10: use the spec's own recommendation for each of H1 to H18. The numbers the spec calls TBD start blank in Settings → arcade and do nothing until the owner sets them. The spec's open questions H1 to H18 (`docs/ASSET_FOUNDRY_UX_SPEC.md`, section H). These include the low-credit threshold, the pack bonus, the vagueness test, the QA checklist, the laziness thresholds and the XP values.
- **C.** Answered 2026-11-10: B.M.O. is an advisor that can act. It sees a summary of real rows and can propose making a world, adding a task or starting a product; each runs only on the owner's YES. Still open: what the AI Chatbot can see and do beyond that. Questions about income, money owed and tax can't get definite answers until the factory holds that data.
- **D.** An off-Mac backup for `data/`. Answered 2026-12-05: the rolling backup goes to a cloud-synced folder the owner picks in Settings → Backups. Open: which folder.
- **E.** Characters, settled 2026-11-03. Each is an original pixel design, and the two side characters face the middle. **GAGE**, the ninja, is IDE on the left. **B.M.O.**, the desk robot with a headset (an original design; only the name is borrowed, at the owner's request), is the AI Chatbot in the middle. **SPARKS**, the wizard, is DAF on the right. The names, roles and bios live in `src/engine/arcade/service.ts`. Custom portraits: the owner can upload their own image for any character on the Hub (under BIO, PORTRAIT & STATS), and it replaces the pixel art until removed (stored under `arcade/portraits/` in the asset folder). A character's job in the app today is to filter: picking one shows only worlds with tasks assigned to it. No AI runs behind any character yet.
- **F. A coding agent behind GAGE** (owner's idea, 2026-11-05, placeholder only). GAGE could become a real coding agent for the owner. Nothing is designed. What it would run on and what it could touch are both undecided, and today's AI providers only exchange text, with no access to files or tools.
- **G. What EYE, CRAFT, TASTE and PATIENCE mean.** The spec names the four character stats but never defines them, and their formulas are open (spec section H). They stay blank until decided.
- **H. The arcade stats page** (owner request, 2026-11-05). This would cover analytics, earnings and performance across live Etsy and Gumroad products and future platforms. Until it exists, STATS opens the back-office Analytics page, and the Hub ticker shows the stats the owner picks.
- **I. A whole-machine tracking system** (owner's idea, 2026-11-05, back burner). Instead of the four spec stats, a system within the system that keeps track of everything about the whole machine. Idea only: nothing is designed, and the owner wants to finish exploring what exists first.
- **J. License wording** (2026-11-17). The classroom and commercial texts in Settings → License text are drafts. The owner decides what each lets a buyer do (for example, whether "commercial" means selling printed copies, or using the files in a client's work) and edits the text. A lawyer's read is worth it before many sales.
- **K. Publishing upgrades still to do.** Item 9 from the ChatGPT review (Notion, Kindle Direct Publishing, Shopify, translations). The owner's first request, ready-made prompts for trackers, planners, calendars and student lists, was never answered. Only the owner can confirm the fee numbers behind "what you keep" still match each marketplace.

---

## Amendment log

| Date | Change |
| --- | --- |
| 2026-11-03 | Article 1 adopted (Asset Foundry / the factory). |
| 2026-11-03 | Constitution expanded to Articles 1 to 9. HAPPY DAFFY named as the arcade game. One source of truth set: GitHub `main` plus the Mac folder. |
| 2026-11-03 | Articles 8 and 9 updated for milestone 2a (owner-built Worlds) and the character naming question. |
| 2026-11-04 | Articles 8 and 9 updated for backup models per AI text provider and the owner's NVIDIA-first text setup. |
| 2026-11-04 | Articles 7, 8 and 9 updated for sample previews on Research & opportunities. |
| 2026-11-04 | Articles 7, 8 and 9 updated for the Mac Dock app (`npm run make-mac-app`). |
| 2026-11-09 | Articles 7 and 8 updated for tags on imports (migration 014). |
| 2026-11-05 | Articles 7, 8 and 9 updated for the Hub, the stats ticker, World Builder drafts, smarter AI help and the first live NVIDIA success. Undecided items F to I added. The UX spec is amended for the Hub, with the owner's approval. |
| 2026-11-06 | Articles 7, 8 and 9 updated for public access at `daf.promptpimps.com` (Cloudflare Tunnel, `remote.publicHosts`, `docs/PUBLIC_ACCESS.md`). Pull request #13 recorded as merged. |
| 2026-11-10 | Article 4.2 lists `geometric-pattern-art` and Article 4.3 records that it was added as a module, as the owner asked when ordering the factory upgrades. Articles 7, 8 and 9 updated for the mandala engine, geometric pattern art and test-browser isolation. |
| 2026-11-10 | Articles 7 and 8 updated for mission reports and the Brief mission (migration 019). |
| 2026-11-10 | Article 4.2 lists the School & Study types (assignment-tracker, timetable, reading-log), as the owner asked when ordering them. Articles 7, 8 and 9 updated for the student types and the unlocked mission. |
| 2026-11-10 | Article 3 corrected, as the owner asked: the 17 back-office screens are now the 17 sidebar pages (Rework and Notes for the AI were missing), with Product detail, Batch review and Missions listed beside them. Article 8 updated for the Arcade settings tab and the Dashboard's provider names. |
| 2026-11-12 | Article 8 updated for Try it first (sample on New product) and reading a mandala picture. |
| 2026-11-17 | Articles 7, 8 and 9 updated for the publishing upgrades (migration 020): structured brief, license tiers, yearly refresh, marketing kit, competitors by family, profit after fees, Hold for research and clickable month tabs. |
| 2026-11-17 | Article 8 corrected, as the owner asked: not every product type produces offline. Illustrated coloring needs an image provider, imported coloring needs the owner's pictures, and bundles need approved products. Article 7 lists the owner's operating manual (`docs/manual/`). |
| 2026-11-18 | Articles 7 and 8 updated for fixing a blocked product from the Build a pack window. |
| 2026-11-18 | Articles 7 and 8 updated for the one marketplace list. |
| 2026-11-18 | Article 4.2 lists the catalog types (Food & Cooking, small business, Health & Fitness), as the owner asked in the approved catalog plan. Articles 7 and 8 updated for the log-sheet and form engines. |
| 2026-12-05 | Articles 7, 8 and 9 updated for stage 1 of the owner's 43-item list: Publishing lock, sharp arcade text, longer AI answers, archived missions, arcade OPTIONS, logs as pop-ups, license in every package, rolling backup. |
| 2026-12-05 | Articles 7 and 8 updated for stage 2: preview tabs and downloads, themes and text size, the General tab with Pause AI, shorter descriptions, the idea inbox (migration 021), and product settings tabs. |
| 2026-12-06 | Articles 7 and 8 updated for stage 3: start screen and slim menu, Settings in eight tabs, Analytics charts; the stage 2 spelling fix. Article 3 is unchanged: the first screen is still called Dashboard (renaming it Home is the owner's call). |
| 2026-12-06 | Articles 7 and 8 updated for stage 4: library sections and who-made-it labels, plain-words Research, Factory floor and scheduler (with stuck-run repair), fee calculator and QA help, in-app answers, Rework workbench, visual editor, design studio and Template guide, holidays for 19 regions. No migration. |
| 2026-12-06 | Articles 7 and 8 updated for stage 5: 8-bit and 16-bit sprite packs with Unity files and the sprite studio, Your product types, Check the free AIs (with what the first live run found), Gumroad drafts, updates and read-back. Migrations 022 (`ai_checks`) and 023 (`custom_product_types`). |
| 2026-12-06 | Articles 7 and 8 updated for stage 6: 3D model packs (import, read, package; migration 024) and Colours per sprite as a pack setting (the 3-colour limit on 8-bit sprites was dropped at the owner's request). |
| 2026-12-06 | Articles 7 and 8 updated for the CodeQL review: the red check is a GitHub billing lock, and two real findings are fixed (the private-address check on pictures fetched from a web link, and the cap on unpacking PNG thumbnails). |
| 2026-12-08 | The one marketplace list and the catalog expansion (pull requests #58 and #59, 2026-11-18) reach `main`. Both had been merged into their stacked parent branches only, so they never shipped; they are now merged with everything built since. |
