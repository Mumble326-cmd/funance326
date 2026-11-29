# funance326

A small static finance tracker PWA.
Live: https://mumble326-cmd.github.io/funance326/

## Documentation
Full project codex at [codex.html](https://mumble326-cmd.github.io/funance326/codex.html).

## Features

- Works fully offline and signed out; data stays on the device (localStorage).
- Optional email/password account (Supabase) to sync across your devices. Each user can only access their own data (Row Level Security).
- Optional Google Drive backup.

## Developer hygiene

- Git hooks are stored in `.githooks/pre-commit`.
- Activate them with `git config core.hooksPath .githooks`.
- The pre-commit hook auto-bumps the version in `sw.js` and the build stamp in `index.html` before every commit.
- `.gitignore` keeps local backups and editor files out of version control.
- `.gitattributes` enforces LF line endings for HTML, JS, JSON, and Markdown files.

## Service worker behavior

- The service worker now only caches same-origin requests for safer offline caching.
- `updateViaCache: 'none'` plus `skipWaiting()`/`clients.claim()` helps new versions activate more reliably.
