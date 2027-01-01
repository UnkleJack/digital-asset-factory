# Asset Foundry

Asset Foundry is the suite. Its production engine is the factory (Digital Asset Factory, DAF), and HAPPY DAFFY is its arcade game. **[CONSTITUTION.md](CONSTITUTION.md) is the canonical record** of names, rules, where things live and current state.

A local-first application that produces printable digital products (calendars, planners, trackers,
journals, budget and invoice templates, log sheets and forms, coloring and activity pages, bundles) and
game assets (pixel sprite packs, 3D model packs), checks them, prepares
marketplace listings and export packages, and tracks what you publish. Everything runs on your
computer; nothing is published without your approval in **Review**.

What it does today, honestly:

| Area | Status |
|---|---|
| Production of 52 built-in product types (PDF, plus CSV/XLSX, SVG or PNG where relevant), every one listed with its settings in [docs/PRODUCT_CATALOG.md](docs/PRODUCT_CATALOG.md). That includes bundles, geometric pattern art as coloring pages or wall-art prints, student trackers, Food & Cooking, small-business and Health & Fitness log sheets, and pixel sprite packs and 3D model packs with Unity files. You can also build your own types in the app (Templates → Your product types) | Works offline with the built-in content library, except illustrated coloring (needs an image provider), imported coloring and 3D model packs (need your files) and bundles (need approved products) |
| AI text — 10 providers (NVIDIA first, then Gemini, OpenRouter, Cerebras, Mistral, GitHub Models, Together, Groq, Hugging Face, Anthropic) with automatic fallback between them | Only NVIDIA has worked with a real key; the rest are built and tested against stand-in servers |
| AI images — 11 providers (OpenAI, Cloudflare Workers AI, Gemini, Together, Hugging Face, Pollinations, Replicate, fal, Grok, OpenRouter, a local server) with automatic fallback | Cloudflare and Pollinations have been verified live; the other providers are not yet verified with real keys |
| QA, packaging, listing drafts, batch approval, export packages | Works |
| Daily production plans (scheduler) | Works while the app is running |
| Gumroad **direct** publishing (opt-in) | Hidden draft create/read/update/delete tested against a live account; **public publication and sales reconciliation not yet verified** |
| Etsy and other marketplaces | Export package + record the URL (direct posting is on the roadmap) |
| Pack builder with AI title/description suggestions | Works (AI part needs a key) |
| Research digest email (best sellers, competitors, 2 vetted ideas) | Built and tested with stand-ins; **needs a live run with real search keys and Gmail** |
| Sales analytics | Gumroad sales pulled automatically every 6 hours; other marketplaces by CSV import |

**New here? Start with [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)** — every key to get, where to get it, and the daily routine. On Windows, see [docs/WINDOWS.md](docs/WINDOWS.md).

**Want a tour of every screen?** [docs/guide/WALKTHROUGH.md](docs/guide/WALKTHROUGH.md) walks through each back-office page and the HAPPY DAFFY arcade, button by button, with screenshots.

**Want to learn it properly?** The owner's operating manual is in [docs/manual/](docs/manual/README.md): a guided start, a chapter for every screen, every product type, thirteen practice lessons, and a reference and troubleshooting section.

**What is checked, and what isn't?** [docs/VERIFICATION_REPORT.md](docs/VERIFICATION_REPORT.md) is the one current report: the last test run, every place the docs disagree with the code, and how to see what is still untested on your Mac. It and [docs/PRODUCT_CATALOG.md](docs/PRODUCT_CATALOG.md) are written from the code by `npm run reports`; the **Catalog & checks** page in the app shows both, plus the products you have made. ([docs/ACCEPTANCE_REPORT.md](docs/ACCEPTANCE_REPORT.md) is the October 2026 record and is kept for history.)

## Requirements

- macOS (Apple Silicon or Intel): tested.
- Windows 11: documented in [docs/WINDOWS.md](docs/WINDOWS.md), but not yet verified on a real Windows computer. Treat it as experimental.
- Linux: untested. macOS uses Keychain; Windows uses encryption tied to the Windows account.
- **Node.js 26** or newer (`node --version`). The app runs TypeScript directly; there is no build step for the server.
- **Google Chrome** is used headless to render PDFs. On macOS it is expected in `/Applications`; Windows can use Chrome or Microsoft Edge (see [docs/WINDOWS.md](docs/WINDOWS.md)). Another path can be set in Settings → Rendering.

## Set up

```bash
npm install
```

```bash
npm start
```

`npm start` builds the web interface, applies database migrations, and serves the app at
**http://127.0.0.1:4317**. Data goes to `./data` unless `DAF_DATA_DIR` says otherwise.

To open it in its own window (a Chrome app window with a separate profile):

```bash
npm run app
```

On a Mac you can also make a Dock app, so one click starts Asset Foundry and opens the arcade
in its own window, with no Terminal:

```bash
npm run make-mac-app
```

It writes `dist-mac/Asset Foundry.app`. Drag it into Applications, open it once, and keep it in
the Dock. Run the command again if Node or this folder moves. If it can't start, it shows an
alert that says why (details in `~/Library/Logs/Asset Foundry.log`).

Optional settings live in `.env` (copy [.env.example](.env.example)). API keys go in
**Settings → AI providers**, which stores them in the macOS Keychain or encrypts them for your Windows
account — never in `.env`, the database, logs or exports.

## AI providers

Without any key, the app still produces every non-illustrated product type using its built-in
content library (labelled that way in every product's provenance) — AI is optional.

For AI-written text, pick one provider in **Settings → Generation → Text provider** and add its key
in **Settings → AI providers**. The first choice is NVIDIA; when it fails the app tries Gemini, OpenRouter,
Cerebras, Mistral, GitHub Models, Together, Groq, Hugging Face and Anthropic, in that order, skipping any
without a key. Some of them:

| Provider | Get a key | Notes |
|---|---|---|
| Anthropic | [console.anthropic.com](https://console.anthropic.com) | Paid; not an automatic backup unless Allow paid fallback is enabled |
| OpenRouter | [openrouter.ai/keys](https://openrouter.ai/keys) | `:free`-suffixed models on their catalog |
| Groq | [console.groq.com/keys](https://console.groq.com/keys) | Fast inference, generous free tier |
| NVIDIA NIM | [build.nvidia.com](https://build.nvidia.com) | The first choice. Free trial API credits, not permanently free |
| Cerebras | [cloud.cerebras.ai](https://cloud.cerebras.ai) | Free tier, rate-limited |
| Together AI | [api.together.ai/settings/api-keys](https://api.together.ai/settings/api-keys) | `-Free`-suffixed models on their catalog |

Gemini, Mistral, GitHub Models and Hugging Face are set up the same way; the manual's
[providers reference](docs/manual/E-reference/04-providers-and-keys.md) lists all ten. You don't need
keys for the ones you don't use. **Free-tier terms,
rate limits and which exact model is free change on each provider's side** — check their pricing
page before relying on it, and use **Settings → AI providers → Test text provider** (makes one real,
possibly billed call) to confirm it actually works before running production. The five
OpenRouter/Groq/NVIDIA/Cerebras/Together entries all speak the same OpenAI-compatible
`/chat/completions` API, so the same code path and model/base-URL settings work for any other
OpenAI-compatible host too — just point the base URL at it.

AI images (for illustrated coloring pages) have eleven providers with a backup order, under **Settings → Generation → Image provider**. The default first choice is OpenAI (paid); the backups start with Cloudflare Workers AI. Pollinations needs no key. See the manual's [providers reference](docs/manual/E-reference/04-providers-and-keys.md).

## Daily use

1. **Ideas** — add product ideas with whatever evidence you have (or import a keyword CSV). The
   score only uses evidence you supply; missing data stays “unknown” and lowers confidence.
2. **Schedule** — create a production plan (time, days, quota, cost limit). While the app
   runs, each scheduled run picks eligible ideas and produces them into a review batch. You can also
   create products directly with **+ New product** at the top of the menu.
3. **Review** — look at the pages, anything the checks flagged and the listing text; approve per shop,
   send back with a note, or reject. What a check stopped is on **Fix**, with the reason. Editing anything after approval cancels the approval.
4. **Listings & posting** — download the export package for an approved listing, publish it yourself
   by following `PUBLISHING_STEPS.md` inside it, then **I posted it myself** with the live URL.
5. **Sales** — import your marketplace's sales CSV or enter numbers; recommendations appear when
   there is evidence for them.

Scheduled runs only happen while the app is running. A run missed while the computer was off is
recorded, and the most recent missed run is caught up at start-up (within the catch-up window in Settings).

**Log off** (bottom of the left menu) stops the server for good. It warns you first if jobs are running.
On a Mac with the background service (`npm run install:macos`) it stays off until you open Asset Foundry
again or next log in. To update after a merge, run `npm run update-app`: it stops the server, pulls main,
runs `npm ci`, rebuilds the screens and starts the app again.

## Importing things you made elsewhere

**Imports** (left menu, under Make) takes images and text you made with other tools.

- **Images** (PNG, JPEG, WebP, GIF): drop them in, say which tool made them and what they are (for
  example "mandala"). Files are recognised by their contents, so a JPEG saved as `.png` is stored as
  `.jpg`. An exact copy of an image already in the library is skipped. Anything that is not an image
  (or is named like a key file, e.g. `client_secret_….json`) is refused. Pick images in the order you
  want the pages and press **Make coloring product**: it goes through QA, listings and Review
  like any other product, and each page records which tool made it.
- **Text examples** (titles, descriptions, tags, page text): the AI is shown up to 8 recent ones that
  fit the job (listing text when it writes listings, page text when it writes pages) and told to match
  their style without copying. Untick "Use as example" to stop using one.

Nothing here trains or fine-tunes a model; the examples ride along in the prompt, the same way your
review notes do. Check each image tool's terms before selling what it made.

## Where your files go

Each product gets a folder named after what it is and the day it was made:

```
data/assets/products/coloring-pages/intricate-mandala-coloring-pages_2026-10-28/
data/assets/products/coloring-pages/intricate-mandala-coloring-pages_2026-10-28-2/   (a second one that day, or a revision)
data/assets/references/images/mandala_2026-11-01.webp                                 (imported images)
```

Products made before this layout live in `products/prd_…/v1`. To move them: quit the app, run
`npm run tidy-folders` to see what would move (nothing changes), then `npm run tidy-folders -- --apply`.
It takes a full backup first and stops if that fails, moves each folder, and updates every stored
path. File names inside the folders do not change, so approvals stay valid. Old folders the database
has no record of are listed and left alone.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Build the web UI and start the app |
| `npm run serve` | Start without rebuilding the web UI |
| `npm run app` | Start the app if needed and open it in an app window |
| `npm run update-app` | Get the newest code from main and start fresh: stops the server (not while jobs run, unless `-- --force`), `git pull --ff-only`, `npm ci`, rebuilds the screens, starts the app |
| `npm run make-mac-app` | Mac only: make `dist-mac/Asset Foundry.app` for the Dock (opens the arcade) |
| `npm run dev` + `npm run dev:web` | Development: server restarts on change; Vite UI on :5173 (set `DAF_DEV=1`) |
| `npm run verify` | Run the type check and every test, record the result, and rewrite the catalog and verification report. Run it before opening a pull request and commit the files it changes |
| `npm run reports` | Rewrite `docs/PRODUCT_CATALOG.md` and `docs/VERIFICATION_REPORT.md` from the code (quick; every web build does it too, except on main) |
| `npm test` | Run the automated tests (renders real PDFs with Chrome). Safe while the app is open: every Chrome the app or a test starts gets its own throwaway profile folder (`daf-chrome-<process>-…` in the temp folder), removed when it closes. Both share the computer, so tests run slower while the app is busy rendering |
| `npm run typecheck` | Type-check server and web code |
| `npm run samples` | Produce one sample of every product type into `verification-output/samples` |
| `npm run migrate` | Apply database migrations (also done automatically at start-up) |
| `npm run tidy-folders` | Show how old `prd_…/v1` folders would be renamed; `-- --apply` backs up, then does it |
| `npm run backup` | Snapshot the database and files into `data/backups` (`-- --list` to list) |
| `npm run restore -- <name>` | Restore a backup (quit the app first) |
| `npm run restore-products` | Show which products in `data/assets/products` can come back into the app; `-- --apply` backs up, then does it |
| `npm run install:macos` | Mac only: run the app as a background service that starts at login (`npm run uninstall:macos` removes it) |
| `npm run portable` | Make a portable copy of the app |
| `npm run clean-verification` | Show which old test folders in `verification-output/` (unchanged for 7 days) would be removed; `-- --apply` removes them. The app also does this weekly |
| `npm run prompt-inventory` | Read your own prompt folders (never changes them, never calls an AI) and write a sorted list to `data/prompt-inventory.md` |

## Backup and restore

- **Settings → Backups** or `npm run backup` makes a consistent snapshot of the database and every
  generated file. With a backup folder chosen it also runs once a day by itself. Authorship records
  (`data/images`) are only ever added to it, never deleted. Migrations also back up automatically before changing the schema.
- To restore: quit the app, run `npm run restore` to list backups, then `npm run restore -- <name>`.
  Your current data is moved aside (not deleted); the command prints where.
- To move to another computer, copy the whole data folder (with the app stopped). API keys are not
  in it — enter them again in Settings on the new machine.

## Where things are

```
src/            server, engine and jobs (TypeScript, run directly by Node)
  engine/       research, scoring, product types, rendering, QA, packaging, listings, approval, publishing, analytics
  jobs/         SQLite-backed job queue, worker and the production pipeline
  scheduler/    production plans and daily runs
  server/       local HTTP API (127.0.0.1 only)
web/            React interface (built into web/dist)
tests/          automated tests (node --test)
scripts/        launch, backup, restore, migrate, samples
docs/           the product catalog and verification report (generated), getting started, the manual,
                the walkthrough, architecture, data model, security, and dated plans and reports
data/           your database, files, logs and backups (git-ignored)
```

## Troubleshooting

| Problem | Fix |
|---|---|
| “Port 4317 is already in use” | Another copy is running — open http://127.0.0.1:4317 — or set `DAF_PORT`. |
| “already running (process N) on this data folder” | Quit the other copy. If it crashed, the lock clears itself once that process is gone. |
| Rendering jobs fail with “Chrome was not found” | Install Google Chrome, or set its path in Settings → Rendering. |
| Products say “built-in content library” | No AI key is configured or the key failed its test; see Settings → AI providers. |
| “Illustrated coloring pages” fail | That type needs an image provider key (Settings → AI providers). |
| A listing says “needs reconciliation” | A publish attempt had an unknown result. Check the shop, then answer **Did it go up?** on Listings & posting. |
| Products missing from the app, but their folders are still in `data/assets/products` | Quit the app and run `npm run restore-products` to see what can come back, then `npm run restore-products -- --apply`. It backs up first. |
| `npm test` is very slow | The app or another test run is rendering at the same time. They no longer share a Chrome profile, but they share the processor and disk; let the other one finish, or quit the app, and run again. |
| Database integrity error at start-up | Restore the latest backup with `npm run restore`. |
| Logs | Settings → Logs & audit, or `data/logs/*.jsonl` (secrets are redacted). |

## License

**Asset Foundry is proprietary software. It is not open source.** All rights are
reserved by UnkleJack unless expressly granted in writing. Viewing or forking
this public repository is subject to GitHub's Terms of Service; no separate
permission is granted to use, copy, modify, redistribute, or commercially
exploit the project.

See [LICENSE](LICENSE) for the full proprietary notice. Third-party libraries,
fonts, assets, and dependencies remain under their own respective licenses.
