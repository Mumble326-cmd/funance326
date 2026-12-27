# funance326

A small static finance tracker PWA.
Live: https://mumble326-cmd.github.io/funance326/

## Documentation
How the app works today: [CLAUDE.md](CLAUDE.md).
`codex.html` describes the May 2026 version and is kept only as history. Don't rely on it.

## Features

- Works fully offline and signed out; data stays on the device (localStorage).
- Optional email/password account (Supabase) to sync across your devices. Each user can only access their own data (Row Level Security).
- Optional Google Drive backup.

## Developer hygiene

- Git hooks are stored in `.githooks/pre-commit`.
- Activate them with `git config core.hooksPath .githooks`.
- The pre-commit hook stops a commit with broken JavaScript (if node is installed), then stamps the version into `sw.js` and `index.html`. It never adds edits you haven't staged.
- `node --test` runs the unit tests. For the browser tests, run `npm install --no-save playwright-core` once, then `node --test tests/browser/*.mjs`.
- `.gitignore` keeps local backups and editor files out of version control.
- `.gitattributes` enforces LF line endings for HTML, JS, JSON, and Markdown files.

## Service worker behavior

- The service worker now only caches same-origin requests for safer offline caching.
- `updateViaCache: 'none'` plus `skipWaiting()`/`clients.claim()` helps new versions activate more reliably.
