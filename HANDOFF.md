# Handoff: Asset Foundry

This is for whoever picks up the code next, a person or a new AI coding session. Paste the **Prompt** section into a new session opened in this folder. The rest is reference.

It is kept short on purpose. Facts that change often (counts, test results, what is merged) live in files the app writes from its own code, so this page points to them instead of repeating them. `npm run reports` checks this page against the code like every other current doc, and any line that drifts shows up in [docs/VERIFICATION_REPORT.md](docs/VERIFICATION_REPORT.md).

---

## Prompt

You are continuing work on **Asset Foundry**. The suite has three parts: the production engine (**the Factory**, also called Digital Asset Factory or DAF), the back-office screens, and the arcade game **HAPPY DAFFY**. It is a local-first Node and TypeScript app (Fastify server, React screens built with Vite, SQLite). It makes printable digital products and game assets, checks them, prepares marketplace listings and export packages, and tracks what is sold. The owner approves every product in Batch approval before anything is exported or published.

**Read first, in this order**
1. [CONSTITUTION.md](CONSTITUTION.md). Names, standing rules, where things are (Article 7), current state (Article 8), what comes next and what is undecided (Article 9). Articles 1 to 6 are the owner's alone: report a problem with them, never edit them.
2. [docs/VERIFICATION_REPORT.md](docs/VERIFICATION_REPORT.md). The last recorded test run and every place a current doc disagrees with the code.
3. [docs/PRODUCT_CATALOG.md](docs/PRODUCT_CATALOG.md). Every built-in product type with its settings, defaults, price, pack rules and marketplaces.
4. [README.md](README.md), then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [TASKS.md](TASKS.md).

**Ground rules**
- GitHub `main` is the master copy. The owner's Mac is the only working copy, and it only pulls from `main` (`npm run update-app`).
- `data/` (the database, every product folder, backups) stays on the computer and is never committed. It is in `.gitignore`.
- The app needs Node 26 (`.nvmrc`). Node runs the `.ts` files directly, with no build step for the server.
- Never run `npm audit fix` (Constitution, Article 5).
- Every change goes in on a pull request. Before opening one, run `npm run typecheck` and `npm run verify`, and commit the three files that `npm run verify` writes. Merging needs the owner's go-ahead (Article 6).
- If a change makes Constitution Articles 7 to 9 untrue, update them in the same pull request.
- When a doc and the code disagree and it isn't clear which one is right, ask the owner. Don't guess.
- The owner works in short sessions and reads replies quickly. Lead with the outcome, keep it plain, and say what is untested.

---

## Reference

### Getting it running

```
npm ci
npm start              # builds the screens, then serves http://127.0.0.1:4317
```

`npm run dev` and `npm run dev:web` run the server and the screens with reloading. The full list of commands, with what each one does, is in the README's **Commands** section.

### Checking your work

| Command | What it does | How long |
| --- | --- | --- |
| `npm run typecheck` | Type-checks the server and the screens | under a minute |
| `npm test` | Every test, one file at a time | about 23 minutes in a cloud session |
| `npm run verify` | The two above, then records the result in `docs/generated/test-results.json` and rewrites the catalog and the report | as long as the tests |
| `npm run reports` | Rewrites `docs/PRODUCT_CATALOG.md` and `docs/VERIFICATION_REPORT.md` from the code (`-- --check` only checks) | seconds |

- `tests/reports.test.ts` fails when the committed catalog or report no longer match the code. Fix it with `npm run reports`.
- Four spelling tests skip when the computer has no system dictionary. That is expected in a cloud session.
- `npm run build:web` also rewrites the two reports, but never on `main` and never as a reason to fail the build, so the Mac's folder stays clean for `git pull --ff-only`.
- A doc line that is right as it stands but trips a check (a dated record, say) can carry `<!-- drift-ok -->`.

### Where to find things

The table in Constitution Article 7 is the map, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts fit together. The places people look for first:

| What | Where |
| --- | --- |
| Server entry point | `src/main.ts` |
| HTTP routes | `src/server/routes/` |
| Product types | `src/engine/producttypes/` (registry: `registry.ts`) |
| Settings, with their defaults | `src/config/settings.ts` |
| Database migrations | `src/db/migrations/` |
| Screens | `web/src/pages/`; every screen's name, menu group and "You're here to" text is in `web/src/screens.ts`, the menu itself in `web/src/nav.tsx` |
| Plain words for anything kicked back | `web/src/kickback.ts`, the card in `web/src/fixCard.tsx` |
| Catalog and verification report | `src/engine/catalog/`, `scripts/reports.ts`, `scripts/verify.ts` |

### What only the Mac can tell you

The cloud has no API keys, no real products and no marketplace accounts. The **Catalog & checks** screen, on the Mac, shows what that computer has actually done: which product types it has made, approved and listed, which AI providers have answered, which marketplaces have had an export or a post, when the last backup ran, and whether the tests have been run there. Treat anything it marks **Not yet** as untested, whatever the code says.

### For the owner's Mac after a merge

```
npm run update-app
```

That stops the server, pulls `main`, runs `npm ci`, rebuilds the screens and starts the app again.
