# Technology Stack

Prefer the libraries below. Do not add a new framework or database driver without a clear reason.

## Languages and runtime

- **Node.js ESM** (`"type": "module"`) for the server and scripts.
- **TypeScript** (~7.0) for the React app in `src/`. The `tsconfig.app.json` uses `verbatimModuleSyntax` and `erasableSyntaxOnly`, so use `import type` for types and avoid enums and parameter properties.

## Frontend (`src/`)

- **React 19** with `react-dom` (`StrictMode` in `src/main.tsx`).
- **Vite 8** with `@vitejs/plugin-react`. The dev server runs on `localhost:5173` and proxies `/api` to `localhost:3001`.
- Plain CSS in `src/App.css` and `src/index.css`. No CSS framework.
- No client-side router, state library, or UI kit. State is React hooks plus `usePersistentState` (localStorage) in `src/collectionStorage.ts`.
- **sql.js** runs the same database logic in the browser for guest mode. The SQLite file is saved in IndexedDB (`src/guest/guestStore.ts`).

## Backend (`server/`)

- **Express 5** (`server/app.js`, `server/index.js`).
- **better-sqlite3** for the shared SQLite database (`server/sqlite-node.js`). Use synchronous calls.
- **Google OAuth** implemented directly in `server/auth.js` with `fetch` and `node:crypto`. There is no Google SDK.
- Security headers and CSP are set in `server/app.js`. Keep `script-src 'self' 'wasm-unsafe-eval'` (needed for sql.js).
- Environment variables: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `APP_DATABASE_PATH` (default `data/app.sqlite`), `PORT` (default 3001). Loaded with `--env-file-if-exists=.env`.

## Tooling

| Task | Command |
| --- | --- |
| Dev (API + Vite) | `npm run dev` |
| Production | `npm run build` then `npm start` |
| Tests | `npm test` (Node's built-in `node --test`, no Jest or Vitest) |
| Type check | `npx tsc -b` (runs as part of `npm run build`) |
| Lint | `npm run lint` (oxlint, config in `.oxlintrc.json`) |
| Load bundled data | `npm run db:load-data` |
| Download icons | `npm run db:sync-icons` |

## Testing conventions

- Tests live in `test/` and use `node:test` and `node:assert/strict`.
- Backend tests use `createSessionApi` (`test/session.js`) for an in-memory database, or `createDatabase(':memory:')`. Call `database.forUser(id)` for a per-user view.
- Keep tests offline. Route tests use `createSessionApi` (`test/session.js`), which returns an Express app wired to an in-memory user database.

## Constraints

- **Data files are the source of truth for the catalog**: `data/v2/souvenirs.json`, `data/v2/heroes-detail.json`, `data/v2/icon_manifest.json`. `data/v1`, `data/v3`, and `data/bkp` are kept for reference. Do not edit them unless asked.
- **Do not commit or edit `data/*.sqlite*`**. They are gitignored and hold user data.
- **Line endings are mixed**. Some files (for example `server/features.js` and `src/App.css`) use CRLF. Use the edit tool rather than scripts that rewrite whole files.
- **Build output** goes to `dist/`, which Express serves when it exists.
- **No cloud or third-party data services** beyond Google sign-in.
