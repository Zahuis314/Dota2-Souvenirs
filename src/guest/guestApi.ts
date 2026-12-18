import initSqlJs from 'sql.js'
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url'
import { registerApiRoutes } from '../../server/api-routes.js'
import { loadCatalogRecords, readV2Sources } from '../../server/catalog-loader.js'
import { initializeDatabase } from '../../server/db.js'
import { createBrowserDatabase, type BrowserDatabase } from './browserDatabase'
import { loadGuestBytes, saveGuestBytes } from './guestStore'
import { createRouter, guestBody } from './router'

// The browser database has one local account. Its rows use the same user_id scoping as server accounts.
const GUEST_USER_ID = 'guest'

type Seed = {
  souvenirs: { items: unknown[]; heroes: unknown[] }
  heroDetails: { heroes: unknown[] }
}

type GuestEngine = {
  router: ReturnType<typeof createRouter>
  database: BrowserDatabase
  view: unknown
}

let engine: Promise<GuestEngine> | undefined

// The catalog is the same data/v2 seed the server loads. It is imported lazily
// so signed-in users never download it.
async function loadSeed(): Promise<Seed> {
  const [souvenirs, heroDetails] = await Promise.all([
    import('../../data/v2/souvenirs.json'),
    import('../../data/v2/heroes-detail.json'),
  ])
  return { souvenirs: souvenirs.default, heroDetails: heroDetails.default }
}

// Clone the seed for every load so the loader cannot change the imported JSON.
function loadRecords(seed: Seed) {
  const sources = readV2Sources(structuredClone(seed.souvenirs), structuredClone(seed.heroDetails))
  return { ...sources, fileCount: 2 }
}

async function openEngine(): Promise<GuestEngine> {
  const [SQL, seed, saved] = await Promise.all([
    initSqlJs({ locateFile: () => sqlWasmUrl }),
    loadSeed(),
    loadGuestBytes(),
  ])
  const database = createBrowserDatabase(SQL, saved)
  const db = initializeDatabase(database)
  const now = new Date().toISOString()
  database
    .prepare(
      `INSERT OR IGNORE INTO users (id, google_sub, email, name, picture, created_at, last_login_at)
      VALUES (?, 'guest', '', 'Guest', '', ?, ?)`,
    )
    .run(GUEST_USER_ID, now, now)
  if (!saved) {
    loadCatalogRecords(loadRecords(seed), db)
    await saveGuestBytes(database.export())
  }

  const catalog = {
    readSouvenirs: () => structuredClone(seed.souvenirs),
    apply: (target: unknown) => loadCatalogRecords(loadRecords(seed), target),
  }
  const router = createRouter()
  registerApiRoutes(router, { body: guestBody, catalog })
  return { router, database, view: db.forUser(GUEST_USER_ID) }
}

function getEngine() {
  engine ??= openEngine().catch((error: unknown) => {
    engine = undefined
    throw error
  })
  return engine
}

// Same contract as fetch() for /api paths: the request runs in this browser and
// the database file is saved after every write.
export async function guestFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input, window.location.origin)
  const method = (init.method ?? 'GET').toUpperCase()
  const current = await getEngine()
  const response = await current.router.handle(
    method,
    url,
    { headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : undefined },
    current.view,
  )
  if (method !== 'GET') await saveGuestBytes(current.database.export())
  return response
}
