# Product Overview

## Purpose

Souvenir Ledger is a web app for tracking a Dota 2 souvenir collection. Players mark which souvenirs they own, see which heroes have all their exclusive souvenirs collected, spend points on hero unlocks, and log games to estimate how long it takes to reach their collection goals.

Catalog data (souvenirs, heroes, and their links) comes from bundled files in `data/v2/`. Icons come from a community wiki and are stored locally in `public/icons`.

## Target users

- Dota 2 players who collect souvenirs from the Midway of Madness event and want to track progress.
- Signed-in users (Google accounts) who keep their own collection across devices.
- Guest users who want to try the app without signing in. Their data stays in the browser only.

Business goals are not written down in the repository. Treat any goal-related suggestion as a question for the product owner.

## Key features

- **Souvenir catalog**: search, filter (completion, unlock status, facets), sort, and view as cards, compact rows, or a table. Bulk completion, wishlist, priority, groups, and notes.
- **Hero roster**: icon-led list. Shows heroes whose exclusive souvenirs are all collected. Heroes can be unlocked or locked. The unlock cost is per account (default 100 points).
- **Hero completed**: a separate green corner and "Mark completed" toggle. This is not related to souvenir completion and does not change unlock state.
- **Account**: level and points. Upgrades cost 88 points at the start, rising by 2 per level up to level 80. Point history supports reversal of entries.
- **Progress planner**: totals points for upgrades and locked heroes. Uses per-win and per-loss point rewards to estimate game counts and match time.
- **Game sessions**: log a session with duration, points earned, result, notes, hero, and souvenirs. Edits adjust the account's points and refuse changes that would make the balance negative.
- **Profiles, goals, filter presets, snapshots, point-rule profiles, activity history.**
- **Data tools**: validate the catalog, preview and apply imports, create and restore full backups, export catalog and point data as JSON or CSV.
- **Accounts**: Google sign-in for everyone (any Google account with a verified email). Guest mode runs the same logic in the browser.

## Constraints and decisions

- **One database**. All signed-in users share `data/app.sqlite`. Each user's data is scoped by `user_id` and `profile_id`. The catalog is shared.
- **Guest data is separate**. It lives in IndexedDB (`souvenir-ledger-guest`) and is never sent to the server. It is not migrated on sign-in.
- **No cloud sync**. This is intentional.
- **Legacy data** (`data/users.sqlite`, `data/users/`, `data/souvenirs.sqlite`) is imported by `server/migrate-legacy.js`. Those files are opened read-only.
- **Catalog content** must be data the user is authorized to use. Keep it local; the app does not fetch catalog data at runtime.
