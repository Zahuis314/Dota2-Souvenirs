import express from 'express'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerApiRoutes } from './api-routes.js'
import { loadDataDirectory } from './data-loader.js'

const projectDataDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'v2')

const expressBody = {
  json: (limit) => express.json({ limit }),
  text: (limit) => express.text({ type: '*/*', limit }),
}

const expressCatalog = {
  readSouvenirs: () => JSON.parse(readFileSync(path.join(projectDataDirectory, 'souvenirs.json'), 'utf8')),
  apply: (database) => loadDataDirectory(projectDataDirectory, database),
}

export function createApi({ auth }) {
  const app = express()

  app.disable('x-powered-by')
  app.use((_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'")
    next()
  })
  app.use((request, response, next) => {
    const startedAt = process.hrtime.bigint()
    const requestPath = request.originalUrl.split('?')[0]
    response.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000
      console.log(JSON.stringify({
        method: request.method,
        path: requestPath,
        status: response.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      }))
    })
    next()
  })

  app.use('/api/auth', auth.router)
  app.use('/api', auth.requireUser)
  app.get('/api/me', (request, response) => response.json({ user: request.user }))

  registerApiRoutes(app, { body: expressBody, catalog: expressCatalog })

  app.use('/api', (request, response) => {
    response.status(404).json({ error: 'API route not found.' })
  })

  return app
}
