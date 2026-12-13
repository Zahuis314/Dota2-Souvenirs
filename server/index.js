import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createApi } from './app.js'
import { createAuth } from './auth.js'
import { createUserDatabases, createUserStore } from './users.js'

const serverDirectory = path.dirname(fileURLToPath(import.meta.url))
const projectDirectory = path.resolve(serverDirectory, '..')
const dataDirectory = path.join(projectDirectory, 'data')
const legacyDatabasePath = process.env.DATABASE_PATH || path.join(dataDirectory, 'souvenirs.sqlite')
const port = Number(process.env.PORT || 3001)

const google = process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  ? {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_REDIRECT_URI || `http://localhost:${port}/api/auth/google/callback`,
  }
  : null

const userStore = createUserStore(process.env.USERS_DATABASE_PATH || path.join(dataDirectory, 'users.sqlite'))
const userDatabases = createUserDatabases({
  directory: path.join(dataDirectory, 'users'),
  dataDirectory: path.join(dataDirectory, 'v2'),
  legacyDatabasePath,
  store: userStore,
})
const auth = createAuth({ store: userStore, userDatabases, google })
const app = createApi({ auth })
const buildDirectory = path.join(projectDirectory, 'dist')

if (!google) console.warn('Google sign-in is disabled: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable it.')

if (existsSync(buildDirectory)) {
  app.use(express.static(buildDirectory))
  app.get('/{*path}', (_request, response) => {
    response.sendFile(path.join(buildDirectory, 'index.html'))
  })
}

const server = app.listen(port, () => {
  console.log(`Souvenir Ledger API listening on http://localhost:${port}`)
})

function shutdown() {
  server.close(() => {
    userDatabases.close()
    userStore.close()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
