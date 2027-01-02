# Funance: project context for Claude Code

## What this is
A personal finance tracker. Single-page web app, installed as a PWA on phones.
No framework, no build step, no bundler. Plain HTML + CSS + JavaScript.
Public: other people use it too, so never break signed-out behaviour.

## Not obvious from the files
- `index.html` is the entire app: HTML, CSS and JS in one file.
- `codex.html` describes the May 2026 version and is mostly out of date, so don't rely on it.
- `digi-funance*.png` and `funance_0X_*.png` are the original mascot art, kept but not used.

## How it's deployed
- Hosted on **GitHub Pages** (static hosting, no server of our own).
- Pushing to `main` rebuilds the live site in ~1 minute: https://mumble326-cmd.github.io/funance326/
- Work on a branch, run the checks, then fast-forward `main`.
- This repo is PUBLIC: no real names, shops, card digits or amounts in code, comments or docs.

## Data model (do not break this)
- Local copy: browser **localStorage** key **`ledger_v7`**. Don't rename it, because every
  existing user's data would disappear.
- All money is stored internally in **LKR**; other currencies convert at display time via
  `state.rates`. Convert both values to LKR before comparing or subtracting.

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
  The secret/service key and the database password must never be committed, because
  this repo is public and that key bypasses Row Level Security.
- Supabase Auth Site URL and Redirect URL are set to the GitHub Pages address.
- Uploads only go through if `updated_at` is unchanged. Pass it back exactly as received. If two
  devices both edited, the app asks which copy to keep.
- `save()` returns false when the phone could not store the ledger. Then nothing may be uploaded,
  deleted from the server or announced as done.
- `funance_sync` also holds `since` (oldest unsent edit), `pending` (uploads with no reply yet) and
  `clear` (bank texts waiting to be deleted).
- `syncState()` knows the facts. `drawSyncStatus()` owns the word at the top and the ONE Home warning:
  add new warnings there, never as extra cards.
- Earlier copies: `snapshotLedger()` keeps the last 3 for 30 days in IndexedDB before anything is
  replaced. Each belongs to one account and is removed when you sign out.
- Password reset: `funance_reset` marks the browser that asked. Never obey a reset link without it.
- `supabase/schema.sql` rebuilds an empty project. Changes to the live one go in `supabase/migrations/`.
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
- ComBank and HNB texts are understood. HNB rows carry `bank:'HNB'`, and `rowAcctId()` sends them to the
  account with "HNB" in its name. With no such account, no balance changes.

## Auto-tagging and shops
- `matchRule()` order: what you taught it (`state.rules`), bank fees and ATM cash, the same shop
  in your history, the same brand, `vendors.json`, then general words (`KEYWORDS`).
- `vendors.json` is PUBLIC: well-known shops only, never personal ones. To add a shop, put its
  name under a category. Personal answers live in `state.rules`, inside the private ledger.
- `Shops to sort` (Spending) lists everything under Other that hasn't been answered for.

## Days, savings and fixed costs
- Read an entry's day with `dateOf()` or `entryDay()`, never `new Date(e.date)`: `day` keeps it in place
  when the phone changes time zone. Bank texts are always Sri Lankan time (`bankTime()`).
- `loggedDays()` decides whether a month has enough entries (60% of days). Every comparison, forecast
  and bit of praise must check it. `state.checked` holds days covered by a statement.
- `reportSplit()` defines Spent, Kept, Saved and Left over. Savings are not spending. `liquids[].savings`
  marks a savings account.
- `state.paidTicks` = {month: [shop key]}. A tick clears "still to come" and never changes a total.
- `askIfPaid()` asks if the money already left. "No" logs the cost with `answerPaid()`, "Yes" only ticks.

## Payday and balances you set
- A balance you type wins over anything older. `settled(e)` is true for an entry made before the last one
  for its account, and `undoAcct()` then leaves the balance alone. `beforeSet()` does the same for old texts,
  which are saved with `acctKept:true`. A cancellation that ARRIVES later still refunds.
- `enteredAt()` reads the time out of the entry's id, because `id()` starts with it. Don't change that format.
- `payPeriod()` = the stretch from one payday to the next. `salaryFor()` accepts a salary up to 10 days early,
  if it is at least half the one before, so a bonus doesn't count. `paydayDay()` is the usual day, not the last.
- `waitingTexts()` counts unchecked bank texts in the payday figure through `qlRead()`, the same code as Quick
  log. It logs nothing and must put `qlRows` back.
- `parked()`: savings can pass through another account on the way out (the owner's seetu does). Money moved there
  since payday is not taken off twice. Such an account must NOT be marked as a savings account.
- A deposit text at another bank defaults to "Moved from" the spending account (`moveFrom()`), because that
  bank sends no text for money going out.
- Wording: "has to last until", never "to spend". A figure shouldn't read like permission.

- `parseReceipt()` reads a ComBank transfer receipt copied as text, in either label order. The fee becomes its own
  entry, because the statement lists it separately. Account numbers must never be saved. A transfer to a person is
  tagged by its narration and never teaches a rule. One sent to yourself at HNB is a move.
- `state.ended` = {shop key: month} for a cost that is finished, like a last instalment. Paying it later undoes that.

## Keep some first (beta)
- `state.plan` = {off, months:{ "2027-01":{keep, what, skip, moved} }}, one per payday month. `planStep()` picks
  the card: ask, set, move or done. `planDue()` leaves unmoved money out of the payday figure.
- Funance can't move money. `planMoved()` only records a move made in the bank app. Those entries carry
  `plan:true`, so `regularCosts()` never mistakes them for a regular saving.
- No streaks, tips or category budgets here: the owner dropped them on purpose.
- `qlAutoCancel()` matches a cancellation only when every possible charge has the same price, tag, month
  and account. Otherwise it asks.
- Undo after Add all lasts 10 seconds. `window.undoUntil` holds back deleting the bank texts until then.

## Notes on entries
- `note` is optional free text on an expense, income or transfer (`cleanNote()`, 140 characters). Keep it out of
  `name`: tagging and duplicate checks read the name. Search reads both. Notes are not in the PDF.
- `noteInput()` draws the box on Quick log cards and import rows, so notes go in before "Add all".

## Balance changes and private names
- `toLkr()` gives NaN without a rate: call `needRate()` or `hasRate()` first. Never assume 1.
- `correctBalance()` is the only way a balance is typed over. It adds a note to
  `state.balanceLog` (date, from, to, `explained`), which syncs with the ledger.
- `explainGap()` turns the gap into an entry on no account, because the balance is already right.
- `state.aliases` holds the owner's own renames for bank names. Never hard-code those.

## Play this month (the replay)
- Each square is one payment. Tapping a square, label, day or month opens one panel (`panel()`), and `trail` is the way
  back. The replay waits while it is open. `zones` are bigger tap areas, checked before the squares.
- Names and notes in a panel go through `esc()`. Buttons carry an index into `T`, never text.
- The skip buttons change `skipN` for this viewing only. Nothing is saved.

## Tapping Home's charts
- `peek(kind, month, ...)` opens the panel on Home and `pkView()` draws it: month, tag, place, entry. Every step must
  add up to the number tapped. It reads the ledger and never changes it.
- It is a `<dialog>`. Its `close` event arrives late, so `onclose` checks that it is still shut.
- New money in the panel needs `.m`, `.sh-amt` or `.sh-row b`, or privacy mode won't blur it.

## Timeline (replaced the Trend bars)
- `drawTrend()` draws it: `tlDays()` gives each day, a day's blocks add up to the day, and the days add up to Spent in
  `reportSplit()`. Days over `top` are cut off with a break, so one big buy can't flatten the rest.
- `tlPlace()` keeps the scroll position. A hidden page can't scroll, so `showPage('home')` calls it again.
- `payWindow()` counts the days after pay (`isPay()`: a salary or a bonus). Regular costs are kept apart, and days nobody
  logged are said out loud. State the figure only: no praise, no telling off.

## Small questions
- `addUsualSalary()` adds a late salary in one tap. `usualSalary()` picks the last one near payday, never a bonus.
- `toAsk()` picks vague payments for "What was that?" on Spending. Skipping sets `noAsk:true` on the entry.
- `neverTaken()` lists what you logged on this account that the statement doesn't explain. It never deletes by itself.
- `rollTo()` animates the balance, then puts the plain text back. Always set the balance through it.

## PDF report
- `buildReport()` writes a separate document into `#report`; the print styles hide the app and show
  only that. New cards on screen do NOT appear in the PDF unless added to `reportMonth()` or `reportAll()`.
- `reportSplit()` sorts a month into regular costs, everyday, one-offs, and saved. The `Savings` category
  counts as money KEPT. "Usual" is the median of the last 3 months, so one wild month can't skew it.
- Page 1 makes ONE suggestion on purpose: people save more with a single goal than with several.
- `rGaps()` finds 4+ days in a row with no entries. They never count as no-spend days, and 7 or more
  replace the headline, because a half-logged month would otherwise look like a thrifty one.
- `rBankDated()`: statement imports carry the bank's posting date, never a weekend, so those months get no
  weekday pattern. `rPlace()` groups branches of a shop by its name in `vendors.json`.
- Empty days can be cash days. ATM withdrawals count as spending when they are taken out, so logging
  the cash purchases as well would count that money twice.
- The browser's own "Save as PDF" makes the file. `document.title` becomes the file name.

## Animated month
- `openStory()` plays the viewed month full screen. `storyData()` works out the numbers, `playStory()` moves
  the tiles. Each tile is one payment and survives every scene, so never redraw tiles from scratch.
- `rHabit()` is shared with the PDF, so both make the same suggestion. Respect `prefers-reduced-motion`.

## Logo and boot animation
- Logo and app icon: an F made of tiles, with a yellow dot (`#ffcf3f`) as the last piece. The dot stands for
  money put away, and it is also the full stop in the wordmark.
- Changing the app icon? Give the files NEW names and update `manifest.json`, `sw.js` and `index.html`.
  Chrome only swaps an installed app's icon when its address changes.
- `bootPlay()` runs once per launch (sessionStorage `funance_boot`). It skips reloads, shared texts and
  `prefers-reduced-motion`, any tap ends it, and a 5 second limit removes it whatever happens.
- `BOOT_CAT` is a 4-frame strip made from the cat art: jump, swat, sit, blink.

## Sounds
- `sfx(name)` plays a sound from `SFX`. No audio files: each one is a few notes made in the browser.
- Any button without its own `sfx()` gets a soft tap automatically. Use `oops(msg)` when something is missing.
- The speaker button in the header turns sounds off (localStorage `funance_sound`, this device only).
- Browsers block sound until the first tap. An app on the home screen may play at launch, so `sfxBoot()`
  checks first and stays silent if it isn't allowed.

## Versioning (automated)
- `.githooks/pre-commit` stamps `funance-YYYYMMDDHHMMSS` into BOTH `sw.js` (`CACHE`) and
  `index.html` (`BUILD`, shown in the footer) on every commit.
- Activate once per clone: `git config core.hooksPath .githooks`.
- The hook stamps only what you staged, and refuses broken JavaScript if node is installed.
- `sw.js`: only `index.html` may block an install. Fonts are cached for good, so a changed font needs a new name.
- A rebase does NOT run the hook, so commit again afterwards to refresh the stamp.
- New SW → `controllerchange` → one auto-reload into the new code.

## Tests
- `node --test` runs the quick ones (Node 22+, nothing to install). GitHub runs everything on every push.
- `tests/browser/` opens the real app in Chrome with a made-up server that can refuse, hang or lose
  uploads. First `npm install --no-save playwright-core`, then `node --test tests/browser/data.mjs`.
- `journey.mjs` lives one made-up month from start to finish against totals worked out by hand.
- `tests/load-app.mjs` pulls the real script out of `index.html`, so tests check the shipped code.
- Changing money maths, SMS parsing or duplicate checks? Add or update a test in the same commit.
- Made-up shops, cards and amounts only.

## How I work
Explain as you go. I'm learning fundamentals, not copy-pasting. Show the diff and let me
review before committing. Keep it tight; I'll ask if I want more depth.
