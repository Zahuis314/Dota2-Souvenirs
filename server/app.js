import express from 'express'
import { parseImport, serializeCsv } from './catalog.js'

export function createApi(database) {
  const app = express()

  app.get('/api/souvenirs', (_request, response) => {
    response.json(database.list())
  })

  app.get('/api/heroes', (_request, response) => {
    response.json(database.listHeroes())
  })

  app.put('/api/heroes/unlocked', express.json({ limit: '10kb' }), (request, response) => {
    const records = request.body?.heroes
    if (!Array.isArray(records) || records.length === 0 || records.length > 100) {
      return response.status(400).json({ error: 'heroes must be a non-empty array of at most 100 updates.' })
    }

    const ids = new Set()
    const updates = []
    for (const record of records) {
      if (typeof record !== 'object' || record === null || Array.isArray(record)) {
        return response.status(400).json({ error: 'Each hero update must be an object.' })
      }
      const id = typeof record.id === 'string' ? record.id.trim() : ''
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(id)) {
        return response.status(400).json({ error: 'Each hero update must contain a valid id.' })
      }
      if (typeof record.unlocked !== 'boolean') {
        return response.status(400).json({ error: 'Each hero update must contain an unlocked boolean.' })
      }
      if (ids.has(id)) return response.status(400).json({ error: `Hero "${id}" appears more than once.` })
      ids.add(id)
      updates.push({ id, unlocked: record.unlocked })
    }

    const heroes = database.setHeroesUnlocked(updates)
    if (!heroes) return response.status(404).json({ error: 'One or more heroes were not found.' })
    return response.json(heroes)
  })

  app.put('/api/heroes/:id/unlocked', express.json({ limit: '10kb' }), (request, response) => {
    if (typeof request.body?.unlocked !== 'boolean') {
      return response.status(400).json({ error: 'unlocked must be true or false.' })
    }
    const hero = database.setHeroUnlocked(request.params.id, request.body.unlocked)
    if (!hero) return response.status(404).json({ error: 'Hero not found.' })
    return response.json(hero)
  })

  app.put('/api/souvenirs/:id/completion', express.json({ limit: '10kb' }), (request, response) => {
    if (typeof request.body?.completed !== 'boolean') {
      return response.status(400).json({ error: 'completed must be true or false.' })
    }
    const item = database.setCompletion(request.params.id, request.body.completed)
    if (!item) return response.status(404).json({ error: 'Souvenir not found.' })
    return response.json(item)
  })

  app.post('/api/import', express.text({ type: '*/*', limit: '5mb' }), (request, response) => {
    const format = request.query.format
    if (format !== 'json' && format !== 'csv') {
      return response.status(400).json({ error: 'Choose a JSON or CSV file.' })
    }

    let parsed
    try {
      parsed = parseImport(request.body, format)
    } catch (error) {
      return response.status(400).json({
        error: error instanceof Error ? error.message : 'The import file could not be read.',
      })
    }
    if (parsed.items.length === 0) {
      return response.status(400).json({
        error: 'No valid entries were found in this file.',
        errors: parsed.errors,
      })
    }

    const counts = database.upsert(parsed.items)
    return response.json({
      ...counts,
      total: database.list().length,
      errors: parsed.errors,
    })
  })

  app.get('/api/export', (request, response) => {
    const items = database.list()
    const format = request.query.format
    if (format === 'json') {
      response.attachment('souvenir-catalog.json').json(items)
      return
    }
    if (format === 'csv') {
      response
        .type('text/csv')
        .attachment('souvenir-catalog.csv')
        .send(serializeCsv(items))
      return
    }
    response.status(400).json({ error: 'Choose a JSON or CSV export format.' })
  })

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: 'API route not found.' })
  })

  return app
}
