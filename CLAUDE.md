# Funance: project context for Claude Code

## What this is
A personal finance tracker. Single-page web app, installed as a PWA on phones.
No framework, no build step, no bundler. Plain HTML + CSS + JavaScript.
Public: other people use it too, so never break signed-out behaviour.

## File structure
- `index.html`: the ENTIRE app. HTML, CSS, and JS all live in this one file.
- `sw.js`: the service worker. Offline support and when users get new code.
- `vendors.json`: shared list of well-known shops and their categories (public).
- `manifest.json`: PWA manifest (name, icons, home-screen install).
- `icon-192.png`, `icon-512.png`: icons. `cat_0X_*.png`: the mascot in six moods. `digi-funance*.png`,
  `funance_0X_*.png`: the original mascot art, kept but not used.
- `codex.html`: an explainer page written for the May 2026 version; much of it is out of date.
- `.githooks/pre-commit`: bumps the version (see below).

## How it's deployed
- Hosted on **GitHub Pages** (static hosting, no server of our own).
- Pushing to `main` rebuilds the live site in ~1 minute: https://mumble326-cmd.github.io/funance326/
- Work on a branch, run the checks, then fast-forward `main`.
- This repo is PUBLIC: no real names, shops, card digits or amounts in code, comments or docs.

## Data model (do not break this)
- Local copy: browser **localStorage** key **`ledger_v7`**. NEVER rename it, or every
  existing user's data disappears.
- All money is stored internally in **LKR**; other currencies convert at display time via
  `state.rates`. Convert both values to LKR BEFORE comparing or subtracting.

## Account & sync (Supabase), added Nov 2026
- Optional email/password login. Signed out = exactly the old behaviour (localStorage only).
- Signed in: `save()` still writes `ledger_v7` first, then `queuePush()` upserts the whole
  state (2s debounce) to the user's single row in `public.ledgers` (`user_id`, `data` jsonb,
  `updated_at`).
- `syncNow()` runs on sign-in, app open, foreground and coming back online:
  - device synced this account before → push if dirty, else pull if cloud is newer
  - cloud empty → upload this device
  - device empty → pull
  - both have data → ask the user (`askWhichCopy`), never overwrite silently
- Device-only fields, never synced: `driveConnected`, `driveFileId`, `lastBackupTimestamp`.
- Sync bookkeeping lives in localStorage key `funance_sync` (not inside `ledger_v7`).
- Security comes from **Row Level Security**: policies allow select/insert/update only where
  `auth.uid() = user_id`. The publishable key in `index.html` is public by design.
  The secret/service key and the database password must NEVER be committed.
- Supabase Auth Site URL and Redirect URL are set to the GitHub Pages address.
- Known trade-off: if two devices both edit offline, the last one to sync wins.
- "Reset everything" also wipes the cloud copy while signed in.

## Google Drive backup
- Separate, optional backup (drive.file scope). GIS loads lazily inside `requestToken()`,
  never on startup (eager loading caused sign-in popups).

## Sharing into Quick log
- Android share (text or a `.md`/`.txt` file) POSTs to `./share`. `sw.js` answers it on the
  device, keeps the text in the `funance-share` cache and opens `index.html?share=1`.
- `qlFromShare()` reads it once and deletes it. Texts shared this way stay on the device.
  Only the MacroDroid route below uses the server.
- Foreign charges keep the original as `fx:{cur,amt}`; `amount` is still LKR.

## Bank SMS sent by the phone (MacroDroid)
- MacroDroid POSTs the raw text to the `sms` edge function (`supabase/functions/sms/index.ts`)
  with an `x-funance-token` header. It saves the text to `public.funance_sms`, but only if
  `isAlert()` says it reads like a finished transaction and `givesCode()` finds no login or approval
  code. `givesCode()` also lives in `index.html`: change both together.
- `connectSms()` makes the token in the browser. Only its SHA-256 is stored (`funance_devices`).
- `checkSms()` shows waiting texts on Home, `reviewSms()` feeds them to Quick log, and
  `clearSms()` deletes them after Add all. The function can only add waiting texts.

## Auto-tagging and shops
- `matchRule()` order: what you taught it (`state.rules`), bank fees and ATM cash, the same shop
  in your history, the same brand, `vendors.json`, then general words (`KEYWORDS`).
- `vendors.json` is PUBLIC: well-known shops only, never personal ones. To add a shop, put its
  name under a category. Personal answers live in `state.rules`, inside the private ledger.
- `Shops to sort` (Spending) lists everything under Other that hasn't been answered for.

## Balance changes and private names
- `correctBalance()` is the only way a balance is typed over. It adds a note to
  `state.balanceLog` (date, from, to, `explained`), which syncs with the ledger.
- `explainGap()` turns the gap into an entry on no account, because the balance is already right.
- `state.aliases` holds the owner's own renames for bank names. Never hard-code those.

## PDF report
- `buildReport()` writes a separate document into `#report`; the print styles hide the app and show
  only that. New cards on screen do NOT appear in the PDF unless added to `reportMonth()` or `reportAll()`.
- `reportSplit()` sorts a month into regular costs, everyday, one-offs, and saved. The `Savings` category
  counts as money KEPT. "Usual" is the median of the last 3 months, so one wild month can't skew it.
- Page 1 makes ONE suggestion on purpose: people save more with a single goal than with several.
- The browser's own "Save as PDF" makes the file. `document.title` becomes the file name.

## Versioning (automated)
- `.githooks/pre-commit` stamps `funance-YYYYMMDDHHMMSS` into BOTH `sw.js` (`CACHE`) and
  `index.html` (`BUILD`, shown in the footer) on every commit.
- Activate once per clone: `git config core.hooksPath .githooks`.
- A rebase does NOT run the hook, so commit again afterwards to refresh the stamp.
- New SW → `controllerchange` → one auto-reload into the new code.

## How I work
Explain as you go. I'm learning fundamentals, not copy-pasting. Show the diff and let me
review before committing. Keep it tight; I'll ask if I want more depth.
