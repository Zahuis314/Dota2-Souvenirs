import { createApi } from '../server/app.js'
import { createAuth } from '../server/auth.js'
import { createUserStore } from '../server/users.js'

// Adds a test user to the shared database. Returns the user's per-user view as `db`.
export function createTestUser(database, { sub = 'test-subject', email = 'tester@example.com' } = {}) {
  const store = createUserStore(database.raw)
  const user = store.upsertGoogleUser({ sub, email, name: 'Tester' })
  return { store, user, db: database.forUser(user.id) }
}

// Builds an API whose requests are made as a signed-in test user, backed by the given database.
export function createSessionApi(database) {
  const { store, user, db } = createTestUser(database)
  const token = store.createSession(user.id)
  const auth = createAuth({ store, database })
  const cookie = `souvenir_session=${token}`
  const sessionFetch = (url, init = {}) => fetch(url, { ...init, headers: { ...init.headers, cookie } })
  return { app: createApi({ auth }), sessionFetch, db }
}
