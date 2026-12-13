import { createHash, randomBytes } from 'node:crypto'
import express from 'express'

const SESSION_COOKIE = 'souvenir_session'
const STATE_COOKIE = 'souvenir_oauth'
const SESSION_MS = 30 * 24 * 60 * 60 * 1000
const STATE_MS = 10 * 60 * 1000
const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'

function readCookies(request) {
  const cookies = {}
  for (const part of (request.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index > 0) cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim()
  }
  return cookies
}

async function fetchGoogleProfile(fetchImpl, google, { code, verifier }) {
  const tokenResponse = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: google.clientId,
      client_secret: google.clientSecret,
      redirect_uri: google.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  })
  if (!tokenResponse.ok) throw new Error(`Google token exchange failed with status ${tokenResponse.status}.`)
  const { access_token: accessToken } = await tokenResponse.json()

  const userResponse = await fetchImpl(GOOGLE_USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
  })
  if (!userResponse.ok) throw new Error(`Google userinfo request failed with status ${userResponse.status}.`)
  const info = await userResponse.json()
  if (!info.sub || !info.email || info.email_verified !== true) {
    throw new Error('The Google account does not have a verified email address.')
  }
  return { sub: info.sub, email: info.email, name: info.name || info.email, picture: info.picture || '' }
}

export function createAuth({ store, userDatabases, google = null, fetchImpl = fetch }) {
  const secureCookies = google ? new URL(google.redirectUri).protocol === 'https:' : false
  const router = express.Router()

  router.get('/google', (_request, response) => {
    if (!google) return response.redirect('/?login=unavailable')
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    response.cookie(STATE_COOKIE, `${state}.${verifier}`, {
      httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/', maxAge: STATE_MS,
    })
    const url = new URL(GOOGLE_AUTHORIZE_URL)
    url.search = new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: google.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString()
    response.redirect(url.href)
  })

  router.get('/google/callback', async (request, response) => {
    const [expectedState, verifier] = (readCookies(request)[STATE_COOKIE] || '').split('.')
    response.clearCookie(STATE_COOKIE, { path: '/' })
    if (!google || !expectedState || !verifier || request.query.state !== expectedState || typeof request.query.code !== 'string') {
      return response.redirect('/?login=failed')
    }
    try {
      const profile = await fetchGoogleProfile(fetchImpl, google, { code: request.query.code, verifier })
      const user = store.upsertGoogleUser(profile)
      response.cookie(SESSION_COOKIE, store.createSession(user.id), {
        httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/', maxAge: SESSION_MS,
      })
      response.redirect('/')
    } catch (error) {
      console.error(`Google sign-in failed: ${error instanceof Error ? error.message : error}`)
      response.redirect('/?login=failed')
    }
  })

  router.post('/logout', (request, response) => {
    const token = readCookies(request)[SESSION_COOKIE]
    if (token) store.deleteSession(token)
    response.clearCookie(SESSION_COOKIE, { path: '/' })
    response.status(204).end()
  })

  function requireUser(request, response, next) {
    const token = readCookies(request)[SESSION_COOKIE]
    const user = token ? store.findSession(token) : null
    if (!user) return response.status(401).json({ error: 'Sign in with Google to continue.' })
    request.user = user
    request.db = userDatabases.open(user.id)
    next()
  }

  return { router, requireUser, store }
}
