# Souvenir Ledger

A locally hosted React app for searching a souvenir catalog and saving completion progress to SQLite. Catalog data is managed locally; import a JSON or CSV file to populate and update your collection.

The icon-led hero roster filters the catalog, highlights heroes whose exclusive souvenirs are all collected, and lets you stage hero lock changes before saving them together from the roster block. A souvenir is unlocked when at least one of its assigned heroes is unlocked; use the unlock-status filter to show locked or unlocked souvenirs. Collected souvenirs show the local date and time they were first marked complete, and clearing completion also clears that timestamp.
Facet counts update to reflect selections in the other active filters.

The account panel tracks level and points. A new account starts at level 34 with 1 point; upgrades start at 88 points and increase by 2 per level, up to level 80. Add points or use **Edit values** to set the level, points, and next upgrade cost manually. Unlocking a hero costs 100 points, charged when staged changes are saved; locking a hero does not refund points.

Point history records additions, manual adjustments, upgrades, hero unlocks, and reversals. Each active entry has a **Reverse** action that restores the points and, when still unchanged, reverses the associated level or hero unlock state. Reversed entries remain in the ledger and cannot be reversed again.

The progress planner totals the points needed for remaining upgrades, currently locked heroes, and both goals together, subtracting the available balance once. Enter and save the actual point rewards for wins and losses to see game-count and total match-time estimates. The average match time defaults to an editable 40-minute estimate; time totals exclude queue and loading time. Reward values default to 0 until configured, and estimates assume every game has the same outcome. Account values and game settings persist in SQLite.

The Collection Workspace adds a dashboard, hero completion view, recommendations, goals, advanced filtering and saved presets, sorting, card/compact/table views, bulk completion, wishlist/priority/group/notes, souvenir details, hero planning and comparisons, game-session logging, point projections and snapshots, point-rule profiles, profiles, persistent UI preferences, keyboard shortcuts, themes, accessibility options, and collection/activity history.

The Data tools panel validates the catalog and database, compares the bundled catalog, previews and applies imports with conflict resolution, creates full backups, restores them, and exports catalog and point data. All local application data is stored in SQLite. Cloud synchronization is intentionally not included.

## Run locally

```sh
npm install
npm run dev
```

The Vite app runs at `http://localhost:5173` and proxies API requests to the local Express server at `http://localhost:3001`. The SQLite database is created at `data/souvenirs.sqlite`.

To run the production build:

```sh
npm run build
npm start
```

## Import format

Use a `.json` file containing an array of entries:

```json
[
  {
    "id": "sample-keepsake",
    "name": "Sample Keepsake",
    "category": "Archive",
    "description": "Optional notes about this entry.",
    "completed": false
  }
]
```

CSV files use the columns `id`, `name`, `category`, `description`, and `completed`. Only `name` is required. If `id` is omitted, the app creates a stable slug from the name.

Importing upserts entries by ID: new entries are added and existing names/details are updated without changing their saved completion status. Invalid rows are reported in the interface; valid rows in the same file are still imported. The app can export the current catalog as CSV or JSON for backup.

Catalog data and images are served locally and are not fetched from a website at runtime. Keep only data you are authorized to use.

To download the hero and souvenir icons listed in `data/v2/icon_manifest.json`, update the v2 JSON files to use local paths, and refresh SQLite:

```sh
npm run db:sync-icons
```

The command downloads PNGs from `https://midway-of-madness-wiki.pages.dev/` into `public/icons`, then reloads the v2 catalog while preserving completion state.

## Load the bundled v2 data files

Load the souvenir records from `data/v2/souvenirs.json` and hero icons from `data/v2/heroes-detail.json` into SQLite with:

```sh
npm run db:load-data
```

The loader validates hero references and data fields, updates existing entries by ID, and preserves each souvenir's saved completion state. Souvenir metadata is retained in SQLite, hero records and icons are stored in `heroes`, and main/flex hero assignments are stored in `souvenir_heroes`. The API exposes the loaded heroes at `/api/heroes`.

## Checks

```sh
npm test
npm run lint
npm run build
```
