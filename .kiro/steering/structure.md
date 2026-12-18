# Project Structure

## Layout

```
.
├── data/
│   ├── app.sqlite            # the one shared database (gitignored)
│   ├── v2/                   # current catalog: souvenirs.json, heroes-detail.json, icon_manifest.json
│   ├── v1/ v3/ bkp/          # older data kept for reference; do not edit
├── public/
│   └── icons/                # hero and souvenir PNGs, served as /icons/...
├── server/                   # Node backend (ESM, .js)
│   ├── index.js              # entry: opens the DB, builds the app, listens on PORT
│   ├── app.js                # createApi(): Express app, security headers, routes
│   ├── api-routes.js         # registerApiRoutes(): every /api route, shared with guest mode
│   ├── auth.js               # Google OAuth routes and requireUser middleware
│   ├── users.js              # user store: Google accounts and login sessions
│   ├── db.js                 # schema (initializeDatabase), catalog queries, forUser() views
│   ├── features.js           # profiles, account, sessions, goals, imports, backups
│   ├── catalog.js            # catalog validation and diff
│   ├── catalog-loader.js / data-loader.js   # read catalog data and load it into the DB
│   ├── icon-assets.js        # db:sync-icons
│   ├── sqlite-node.js        # createDatabase(): better-sqlite3 wrapper
│   └── migrate-legacy.js     # one-time import of old per-user databases
├── src/                      # React app (TypeScript)
│   ├── main.tsx              # root render, wraps App in AuthGate
│   ├── AuthGate.tsx          # sign-in screen, guest or Google
│   ├── App.tsx               # main page: catalog, hero roster, account, planner
│   ├── CollectionTools.tsx   # workspace tools: dashboard, sessions, goals, profiles, data tools
│   ├── collectionStorage.ts  # apiFetch/apiRequest, usePersistentState, export helpers
│   ├── heroExclusiveProgress.ts  # pure function: which heroes have all exclusives
│   ├── types.ts              # shared domain types
│   ├── App.css / index.css
│   └── guest/                # guest mode, all in the browser
│       ├── guestMode.ts      # isGuestSession()
│       ├── guestStore.ts     # IndexedDB read/write of the sql.js file
│       ├── browserDatabase.ts # better-sqlite3-compatible wrapper over sql.js
│       ├── guestApi.ts       # runs registerApiRoutes() in the browser
│       └── router.ts         # small Express-style router for the browser
├── test/                     # node:test files, one per area
├── .kiro/steering/           # this folder: product, tech, structure
└── README.md
```

## Architecture decisions

- **Shared API code**. `server/api-routes.js` is the only place API routes are defined. Express (`server/app.js`) and guest mode (`src/guest/guestApi.ts`) both call `registerApiRoutes()`. Add new endpoints there, not in one of the two hosts.
- **Per-user scoping**. Routes get `request.db`, which is `database.forUser(userId)`. Every query must filter by the user's id and, for profile data, by `profile_id`. Never query another user's rows.
- **Catalog is shared**. `souvenirs`, `heroes`, and `souvenir_heroes` have no user column. The `users` and `sessions` (login) tables are created in `db.js`. Per-user state lives in `user_souvenirs`, `user_heroes`, and the profile tables (`profile_accounts`, `game_sessions`, `game_session_souvenirs`, `account_point_transactions`, and so on).
- **Schema changes**. Add tables in `server/db.js` `initializeDatabase`. For a new column on an existing table, use an `ALTER TABLE` guarded by a `PRAGMA table_info` check (see `user_heroes.completed`), so older databases upgrade in place.
- **Transactions and audit**. Writes that change points use `db.transaction(...)`, add an `account_point_transactions` row, and add an activity entry. Follow the pattern in `features.js` `updateSession` and `deleteSession`.
- **Errors**. Route handlers catch errors and call `respondDatabaseError`. Throw `Error` messages that are safe to show to the user.

## Naming conventions

- **Server files**: short lowercase names (`db.js`, `auth.js`) or kebab-case for multi-word names (`api-routes.js`, `icon-assets.js`).
- **React components**: PascalCase `.tsx` files (`App.tsx`, `AuthGate.tsx`). Component names match the file name.
- **Other TypeScript modules**: camelCase (`collectionStorage.ts`, `heroExclusiveProgress.ts`).
- **Tests**: kebab-case `*.test.js` in `test/`. Helpers such as `session.js` have no `.test` suffix.
- **Database**: snake_case tables and columns. Map to camelCase in JS with `AS` aliases (`started_at AS startedAt`).
- **API**: `/api/<resource>` with `:id` params. `PUT` updates, `POST` creates, `DELETE` removes. Sub-resources use `/api/heroes/:id/completed` style paths.
- **IDs**: souvenir and hero IDs come from the catalog data. Do not change them.

## Import patterns

- **Server (ESM)**: use `.js` extensions on relative imports (`import { createApi } from './app.js'`). Use `node:` prefixes for built-ins (`node:crypto`, `node:path`).
- **Frontend (TypeScript)**: relative imports without extensions in most files (`import CollectionTools from './CollectionTools'`). `main.tsx` uses `.tsx`. Use `import type` for type-only imports (required by `verbatimModuleSyntax`).
- **Browser code** in `src/guest/` imports from `../../server/db.js` and `../../server/api-routes.js`. Keep server modules free of Node-only APIs when they must run in the browser. `api-routes.js` and `db.js` must stay browser-safe.
- **Tests** import from `../server/...` and `./session.js`.

## Where to put new code

| Change | Location |
| --- | --- |
| New API endpoint | `server/api-routes.js` (and the logic in `server/features.js` or `server/db.js`) |
| New table or column | `server/db.js` `initializeDatabase` |
| New UI section | `src/CollectionTools.tsx` for workspace panels, `src/App.tsx` for catalog and roster |
| New API client helper | `src/collectionStorage.ts` |
| Pure rule logic in the UI | a small module in `src/` (like `heroExclusiveProgress.ts`) with a test in `test/` |
| Backend test | `test/backend-expansion.test.js` or a new `test/<area>.test.js` |
