import assert from 'node:assert/strict'
import { once } from 'node:events'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createApi } from '../server/app.js'
import { createAuth } from '../server/auth.js'
import { loadDataDirectory } from '../server/data-loader.js'
import { createDatabase } from '../server/sqlite-node.js'
import { createUserStore } from '../server/users.js'

const google = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  redirectUri: 'http://127.0.0.1/api/auth/google/callback',
}
const dataDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'v2')

// Stands in for Google's token and userinfo endpoints. Profiles are keyed by the authorization code.
function fakeGoogle(profiles) {
  return async (url, init) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(init.body)
      const code = body.get('code')
      if (!profiles[code] || body.get('client_secret') !== google.clientSecret) {
        return new Response('invalid_grant', { status: 400 })
      }
      return Response.json({ access_token: `token-${code}` })
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      const code = init.headers.authorization.replace('Bearer token-', '')
      return Response.json(profiles[code])
    }
    throw new Error(`Unexpected request to ${url}`)
  }
}

async function startServer(context, { database = createDatabase(':memory:'), google: config = google, fetchImpl } = {}) {
  const store = createUserStore(database.raw)
  const auth = createAuth({ store, database, google: config, fetchImpl })
  const server = createApi({ auth }).listen(0)
  context.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    database.close()
  })
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

function sessionCookieFrom(response) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('souvenir_session='))
  return cookie ? cookie.split(';')[0] : null
}

// Runs the same redirects a browser would, returning the session cookie Google sign-in issues.
async function signIn(baseUrl) {
  const start = await fetch(`${baseUrl}/api/auth/google`, { redirect: 'manual' })
  assert.equal(start.status, 302)
  const authorizeUrl = new URL(start.headers.get('location'))
  assert.equal(authorizeUrl.origin, 'https://accounts.google.com')
  assert.equal(authorizeUrl.searchParams.get('code_challenge_method'), 'S256')
  const stateCookie = start.headers.getSetCookie()[0].split(';')[0]
  return { stateCookie, state: authorizeUrl.searchParams.get('state') }
}

async function completeSignIn(baseUrl, code, { stateCookie, state }) {
  return fetch(`${baseUrl}/api/auth/google/callback?code=${code}&state=${state}`, {
    redirect: 'manual',
    headers: { cookie: stateCookie },
  })
}

async function signInAs(baseUrl, code) {
  const { stateCookie, state } = await signIn(baseUrl)
  const callback = await completeSignIn(baseUrl, code, { stateCookie, state })
  assert.equal(callback.headers.get('location'), '/')
  const cookie = sessionCookieFrom(callback)
  assert.ok(cookie, 'expected a session cookie')
  return cookie
}

test('API requests require a signed-in user', async (context) => {
  const baseUrl = await startServer(context)

  const me = await fetch(`${baseUrl}/api/me`)
  assert.equal(me.status, 401)
  const souvenirs = await fetch(`${baseUrl}/api/souvenirs`)
  assert.equal(souvenirs.status, 401)
  const forged = await fetch(`${baseUrl}/api/souvenirs`, { headers: { cookie: 'souvenir_session=forged' } })
  assert.equal(forged.status, 401)
})

test('Google sign-in reports unavailable when credentials are not configured', async (context) => {
  const baseUrl = await startServer(context, { google: null })

  const response = await fetch(`${baseUrl}/api/auth/google`, { redirect: 'manual' })
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), '/?login=unavailable')
})

test('Google sign-in creates a session and rejects a mismatched state', async (context) => {
  const profiles = {
    'good-code': { sub: 'google-1', email: 'ada@example.com', email_verified: true, name: 'Ada', picture: '' },
  }
  const baseUrl = await startServer(context, { fetchImpl: fakeGoogle(profiles) })

  const cookie = await signInAs(baseUrl, 'good-code')
  const me = await fetch(`${baseUrl}/api/me`, { headers: { cookie } })
  assert.equal(me.status, 200)
  const { user } = await me.json()
  assert.equal(user.email, 'ada@example.com')
  assert.equal(user.name, 'Ada')

  const { stateCookie } = await signIn(baseUrl)
  const forgedCallback = await completeSignIn(baseUrl, 'good-code', { stateCookie, state: 'not-the-state' })
  assert.equal(forgedCallback.headers.get('location'), '/?login=failed')
  assert.equal(sessionCookieFrom(forgedCallback), null)
})

test('unverified Google accounts cannot sign in', async (context) => {
  const profiles = {
    'unverified-code': { sub: 'google-2', email: 'eve@example.com', email_verified: false, name: 'Eve', picture: '' },
  }
  const baseUrl = await startServer(context, { fetchImpl: fakeGoogle(profiles) })

  const { stateCookie, state } = await signIn(baseUrl)
  const callback = await completeSignIn(baseUrl, 'unverified-code', { stateCookie, state })
  assert.equal(callback.headers.get('location'), '/?login=failed')
  assert.equal(sessionCookieFrom(callback), null)
})

test('each account has its own collection and logout ends the session', async (context) => {
  const database = createDatabase(':memory:')
  loadDataDirectory(dataDirectory, database)
  const profiles = {
    'ada-code': { sub: 'google-ada', email: 'ada@example.com', email_verified: true, name: 'Ada' },
    'bob-code': { sub: 'google-bob', email: 'bob@example.com', email_verified: true, name: 'Bob' },
  }
  const baseUrl = await startServer(context, { database, fetchImpl: fakeGoogle(profiles) })

  const adaCookie = await signInAs(baseUrl, 'ada-code')
  const bobCookie = await signInAs(baseUrl, 'bob-code')
  const [souvenir] = await (await fetch(`${baseUrl}/api/souvenirs`, { headers: { cookie: adaCookie } })).json()
  const saved = await fetch(`${baseUrl}/api/souvenirs/${souvenir.id}/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', cookie: adaCookie },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(saved.status, 200)

  const adaItem = (await (await fetch(`${baseUrl}/api/souvenirs`, { headers: { cookie: adaCookie } })).json())
    .find((item) => item.id === souvenir.id)
  const bobItem = (await (await fetch(`${baseUrl}/api/souvenirs`, { headers: { cookie: bobCookie } })).json())
    .find((item) => item.id === souvenir.id)
  assert.equal(adaItem.completed, true)
  assert.equal(bobItem.completed, false)

  const logout = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { cookie: adaCookie } })
  assert.equal(logout.status, 204)
  const afterLogout = await fetch(`${baseUrl}/api/me`, { headers: { cookie: adaCookie } })
  assert.equal(afterLogout.status, 401)
  const bobStillIn = await fetch(`${baseUrl}/api/me`, { headers: { cookie: bobCookie } })
  assert.equal(bobStillIn.status, 200)
})
