import { mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createApi } from './app.js'
import { createDatabase } from './db.js'

const serverDirectory = path.dirname(fileURLToPath(import.meta.url))
const projectDirectory = path.resolve(serverDirectory, '..')
const databasePath = process.env.DATABASE_PATH || path.join(projectDirectory, 'data', 'souvenirs.sqlite')
mkdirSync(path.dirname(databasePath), { recursive: true })

const database = createDatabase(databasePath)
const app = createApi(database)
const buildDirectory = path.join(projectDirectory, 'dist')

if (existsSync(buildDirectory)) {
  app.use(express.static(buildDirectory))
  app.get('/{*path}', (_request, response) => {
    response.sendFile(path.join(buildDirectory, 'index.html'))
  })
}

const port = Number(process.env.PORT || 3001)
const server = app.listen(port, () => {
  console.log(`Souvenir Ledger API listening on http://localhost:${port}`)
})

function shutdown() {
  server.close(() => {
    database.close()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
