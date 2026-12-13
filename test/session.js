import { createApi } from '../server/app.js'
import { createAuth } from '../server/auth.js'
import { createUserStore } from '../server/users.js'

// Builds an API whose requests are made as a signed-in user, backed by the given database.
export function createSessionApi(database) {
  const store = createUserStore(':memory:')
  const user = store.upsertGoogleUser({ sub: 'test-subject', email: 'tester@example.com', name: 'Tester' })
  const token = store.createSession(user.id)
  const auth = createAuth({ store, userDatabases: { open: () => database } })
  const cookie = `souvenir_session=${token}`
  const sessionFetch = (url, init = {}) => fetch(url, { ...init, headers: { ...init.headers, cookie } })
  return { app: createApi({ auth }), sessionFetch }
}
