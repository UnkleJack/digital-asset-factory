# Backups and data safety

**Verification:** commands read from `package.json` and `scripts/`; a backup was made live in a throwaway copy (22 products, 416 files, about 46 MB); the state of your real backups was read from the file system (VERIFIED). **A real restore was not run** (restores are destructive and were never run in this pass).

## The one thing to know
`data/` holds your database, every product file, logs and backups. It is **never in Git**. It is backed up off the Mac only once you choose a cloud-synced **Backup folder** in Settings → Backups (Constitution, Undecided D). The Constitution's rule: **back up before touching data**.

## What a backup contains
Since 2026-12-05 there is **one rolling backup**, updated in place each time instead of a new full copy every time. It lives in `data/backups/rolling/`, or in an "Asset Foundry backup" folder inside the Backup folder you choose. It holds `daf.sqlite` (the database, copied whole and checked), `daf.previous.sqlite` (the copy before that), `assets/` (every generated file: only new or changed files are copied, and files the app no longer has are removed), `images/` (the authorship records, which are only ever added: nothing is deleted from here, and a record that lost something never replaces the fuller copy) and `backup.json` (counts, size and what the last run changed). **See what's inside** on Settings → Backups lists its products and files by folder. **API keys are not included** (they live in the Keychain), so enter them again on a new machine. The Chrome window's cache (`data/chrome-app-profile`) is never backed up.

Older backups made before then are full copies in `data/backups/backup-<time>/`. Settings → Backups lists them under **Old full copies**, where you can look inside and **Delete** them to free space.

## When backups happen
- **By hand:** Settings → Backups → **Back up now**, or `npm run backup` (`-- --list` to list).
- **Automatically:** a database-only `pre-migrate-<time>.sqlite` before any schema change; and the rolling backup is updated before `tidy-folders --apply` and `restore-products --apply`.
- **Once a day by itself**, while the app is on, once a **Backup folder** is chosen. A day the app was off is caught up a few minutes after it starts. If one fails, Settings → Backups says why and the app tries again an hour later. With no folder chosen nothing runs by itself, because a copy on the same disk doesn't protect you from losing the disk.
- **It won't start** without room for the new files plus 200 MB.

## The state of your real backups (2026-11-17)
The newest full backup was `backup-2026-11-11` and held **21 products**; the database held **35**. About 14 products were not in any full backup. **Run `npm run backup` now and again before any recovery work, and weekly.**

## Restore
1. Quit the app.
2. `npm run restore` (lists backups), then `npm run restore -- rolling` (or the name of an old full copy).
3. Your current data is moved to `data/pre-restore-<time>/`, not deleted. The backup is integrity-checked first. Authorship records are put together instead of swapped: missing ones come back, newer ones stay. The command refuses to run while the app is open.

## Other data commands (dry run unless told otherwise)

| Command | What it does | Safety |
| --- | --- | --- |
| `npm run restore-products` | Re-registers product folders missing from the database | Dry run; `-- --apply` backs up first, needs the app closed, puts items in a batch "Restored products" |
| `npm run tidy-folders` | Renames old `prd_.../v1` folders to readable names | Dry run; `-- --apply` backs up first |
| `npm run clean-verification` | Removes old throwaway folders inside `verification-output/` (unchanged for 7 days) | Dry run; `-- --apply`; never touches `data/`; the app also runs it weekly |
| `npm run portable` | Zips a portable copy | Data excluded by default |
| `npm run migrate` | Applies pending migrations (also automatic) | Backs up first |
| `npm run samples` | One sample of each type in a temp folder | Safe |

## Data-safety practices
1. Back up before: moving, renaming or restoring anything in `data/`; upgrading; running `--apply`.
2. Keep `data/` out of iCloud, Dropbox or OneDrive while the app runs; the database can be damaged.
3. Copy `data/backups` to an external drive or cloud storage you control. This is the off-Mac copy that does not exist yet.
4. Keep API keys out of git, notes and chats. Never import a Google OAuth `client_secret` file.
5. To test or screenshot, use a **throwaway copy** with its own data folder (`DAF_DATA_DIR`), as this manual did.
6. Pull only from `main` onto the Mac (`git pull`, `npm ci`, then start). The Mac folder is the only working copy.

---
**Previous:** [Errors and recovery](07-errors-and-recovery.md) · **Back:** [Manual home](../README.md)
