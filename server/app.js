import express from 'express'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseImport, serializeCsv } from './catalog.js'
import { loadDataDirectory } from './data-loader.js'

export function createApi({ auth }) {
  const app = express()
  const json = express.json({ limit: '20mb' })

  app.disable('x-powered-by')
  app.use((_request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'")
    next()
  })
  app.use((request, response, next) => {
    const startedAt = process.hrtime.bigint()
    response.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000
      console.log(JSON.stringify({
        method: request.method,
        path: request.path,
        status: response.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      }))
    })
    next()
  })

  const respondDatabaseError = (response, error) => response.status(400).json({
    error: error instanceof Error ? error.message : 'The request could not be completed.',
  })

  const profileId = (request) => {
    const value = request.query.profileId
    return typeof value === 'string' && value ? value : undefined
  }

  const fullCsv = (backup) => {
    const rows = []
    for (const [table, records] of Object.entries(backup)) {
      if (!Array.isArray(records)) continue
      for (const record of records) rows.push([table, JSON.stringify(record)])
    }
    const escape = (value) => {
      const text = String(value)
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }
    return ['table,data', ...rows.map((row) => row.map(escape).join(','))].join('\r\n')
  }

  const catalogDiff = (database) => {
    const currentFile = fileURLToPath(import.meta.url)
    const sourceFile = path.resolve(path.dirname(currentFile), '..', 'data', 'v2', 'souvenirs.json')
    const source = JSON.parse(readFileSync(sourceFile, 'utf8'))
    const parsed = parseImport(JSON.stringify(source.items), 'json')
    if (parsed.errors.length) throw new Error(`Catalog source is invalid: ${parsed.errors[0].message}`)
    const incoming = new Map(parsed.items.map((item) => [item.id, item]))
    const existing = new Map(database.list().map((item) => [item.id, {
      id: item.id,
      name: item.name,
      category: item.category,
      description: item.description,
      completed: item.completed,
      sourceData: {
        slug: item.slug,
        summary: item.summary,
        poolType: item.poolType,
        iconUrl: item.iconUrl,
        heroIconUrl: item.heroIconUrl,
        chapter: item.chapter,
        cooldown: item.cooldown,
        mainHeroes: item.mainHeroes,
        flexHeroes: item.flexHeroes,
        tags: item.tags,
        augmentIds: item.augmentIds,
        onlyHero: item.onlyHero,
      },
    }]))
    const added = []
    const removed = []
    const changed = []
    for (const [id, item] of incoming) {
      if (!existing.has(id)) added.push(item)
      else if (JSON.stringify(existing.get(id)) !== JSON.stringify(item)) {
        changed.push({ id, current: existing.get(id), incoming: item })
      }
    }
    for (const [id, item] of existing) if (!incoming.has(id)) removed.push(item)
    return {
      source: 'data/v2/souvenirs.json',
      counts: { added: added.length, removed: removed.length, changed: changed.length, unchanged: incoming.size - added.length - changed.length },
      added,
      removed,
      changed,
    }
  }

  app.use('/api/auth', auth.router)
  app.use('/api', auth.requireUser)
  app.get('/api/me', (request, response) => response.json({ user: request.user }))

  app.get('/api/account', (request, response) => {
    response.json(request.db.getAccount())
  })

  app.get('/api/account/transactions', (request, response) => {
    response.json(request.db.listPointTransactions())
  })

  app.post('/api/account/transactions/:id/reverse', (request, response) => {
    const id = Number(request.params.id)
    if (!Number.isSafeInteger(id) || id <= 0) {
      return response.status(400).json({ error: 'Transaction id must be a positive integer.' })
    }
    const result = request.db.reversePointTransaction(id)
    if (result.status === 'not_found') {
      return response.status(404).json({ error: 'Point transaction not found.' })
    }
    if (result.status === 'already_reversed') {
      return response.status(409).json({ error: 'This transaction has already been reversed.' })
    }
    if (result.status === 'not_reversible') {
      return response.status(409).json({ error: 'This transaction cannot be reversed.' })
    }
    if (result.status === 'state_changed') {
      return response.status(409).json({
        error: 'This transaction cannot be reversed because its account or hero state has changed.',
      })
    }
    if (result.status === 'insufficient_points') {
      return response.status(409).json({
        error: 'Not enough points to reverse this transaction.',
        availablePoints: result.availablePoints,
      })
    }
    return response.json({ account: result.account, transactionId: result.transactionId })
  })

  app.put('/api/account', express.json({ limit: '10kb' }), (request, response) => {
    const { level, points, nextUpgradeCost } = request.body ?? {}
    const maxLevel = request.db.getAccount().maxLevel
    if (!Number.isSafeInteger(level) || level < 0 || level > maxLevel) {
      return response.status(400).json({ error: `level must be an integer between 0 and ${maxLevel}.` })
    }
    if (!Number.isSafeInteger(points) || points < 0) {
      return response.status(400).json({ error: 'points must be a non-negative integer.' })
    }
    if (level === maxLevel ? nextUpgradeCost !== null : (
      !Number.isSafeInteger(nextUpgradeCost) || nextUpgradeCost < 0 || nextUpgradeCost > 1000000000
    )) {
      return response.status(400).json({
        error: level === maxLevel
          ? 'nextUpgradeCost must be null at maximum level.'
          : 'nextUpgradeCost must be a non-negative integer no greater than 1000000000.',
      })
    }
    return response.json(request.db.setAccount({ level, points, nextUpgradeCost }))
  })

  app.post('/api/account/points', express.json({ limit: '10kb' }), (request, response) => {
    const amount = request.body?.amount
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000) {
      return response.status(400).json({ error: 'amount must be a positive integer no greater than 1000000.' })
    }
    const account = request.db.addPoints(amount)
    if (!account) return response.status(409).json({ error: 'The account point balance is too large to update.' })
    return response.json(account)
  })

  app.post('/api/account/upgrade', express.json({ limit: '10kb' }), (request, response) => {
    const result = request.db.upgradeAccount()
    if (result.status === 'max_level') {
      return response.status(409).json({ error: 'The account is already at maximum level.' })
    }
    if (result.status === 'insufficient_points') {
      return response.status(409).json({
        error: 'Not enough points for this upgrade.',
        requiredPoints: result.requiredPoints,
        availablePoints: result.availablePoints,
      })
    }
    return response.json({ account: result.account, cost: result.cost })
  })

  app.put('/api/account/game-rewards', express.json({ limit: '10kb' }), (request, response) => {
    const { pointsPerWin, pointsPerLoss, averageMatchMinutes } = request.body ?? {}
    if (
      !Number.isSafeInteger(pointsPerWin) ||
      pointsPerWin < 0 ||
      pointsPerWin > 1000000 ||
      !Number.isSafeInteger(pointsPerLoss) ||
      pointsPerLoss < 0 ||
      pointsPerLoss > 1000000 ||
      typeof averageMatchMinutes !== 'number' ||
      !Number.isFinite(averageMatchMinutes) ||
      averageMatchMinutes <= 0 ||
      averageMatchMinutes > 300
    ) {
      return response.status(400).json({
        error: 'Game rewards must be integers from 0 to 1000000, and averageMatchMinutes must be greater than 0 and at most 300.',
      })
    }
    return response.json(request.db.setGameRewards({ pointsPerWin, pointsPerLoss, averageMatchMinutes }))
  })

  app.get('/api/souvenirs', (request, response) => {
    response.json(request.db.list())
  })

  app.get('/api/heroes', (request, response) => {
    response.json(request.db.listHeroes())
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

    const result = request.db.setHeroesUnlocked(updates)
    if (result.status === 'not_found') {
      return response.status(404).json({ error: 'One or more heroes were not found.' })
    }
    if (result.status === 'insufficient_points') {
      return response.status(409).json({
        error: 'Not enough points to unlock the selected heroes.',
        requiredPoints: result.requiredPoints,
        availablePoints: result.availablePoints,
      })
    }
    return response.json({
      heroes: result.heroes,
      account: result.account,
      pointsSpent: result.pointsSpent,
    })
  })

  app.put('/api/heroes/:id/unlocked', express.json({ limit: '10kb' }), (request, response) => {
    if (typeof request.body?.unlocked !== 'boolean') {
      return response.status(400).json({ error: 'unlocked must be true or false.' })
    }
    const result = request.db.setHeroUnlocked(request.params.id, request.body.unlocked)
    if (result.status === 'not_found') return response.status(404).json({ error: 'Hero not found.' })
    if (result.status === 'insufficient_points') {
      return response.status(409).json({
        error: 'Not enough points to unlock this hero.',
        requiredPoints: result.requiredPoints,
        availablePoints: result.availablePoints,
      })
    }
    return response.json({
      hero: result.heroes[0],
      account: result.account,
      pointsSpent: result.pointsSpent,
    })
  })

  app.put('/api/souvenirs/:id/completion', express.json({ limit: '10kb' }), (request, response) => {
    if (typeof request.body?.completed !== 'boolean') {
      return response.status(400).json({ error: 'completed must be true or false.' })
    }
    const item = request.db.setCompletion(request.params.id, request.body.completed)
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

    const counts = request.db.upsert(parsed.items)
    return response.json({
      ...counts,
      total: request.db.list().length,
      errors: parsed.errors,
    })
  })

  app.get('/api/export', (request, response) => {
    const items = request.db.list()
    const format = request.query.format
    if (request.query.scope === 'full') {
      const backup = request.db.backup()
      if (format === 'json') {
        response.attachment('souvenir-backup.json').json(backup)
        return
      }
      if (format === 'csv') {
        response.type('text/csv').attachment('souvenir-backup.csv').send(fullCsv(backup))
        return
      }
    }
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

  app.get('/api/export/full.json', (request, response) => {
    response.attachment('souvenir-backup.json').json(request.db.backup())
  })

  app.get('/api/export/full.csv', (request, response) => {
    response.type('text/csv').attachment('souvenir-backup.csv').send(fullCsv(request.db.backup()))
  })

  app.get('/api/profiles', (request, response) => response.json(request.db.listProfiles()))
  app.post('/api/profiles', json, (request, response) => {
    try {
      response.status(201).json(request.db.createProfile(request.body))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.put('/api/profiles/:id', json, (request, response) => {
    try {
      response.json(request.db.updateProfile(request.params.id, request.body))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.delete('/api/profiles/:id', (request, response) => {
    try {
      response.json(request.db.deleteProfile(request.params.id))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.put('/api/profiles/:id/active', (request, response) => {
    try {
      response.json(request.db.setActiveProfile(request.params.id))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/preferences', (request, response) => {
    try {
      response.json(request.db.listPreferences(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.put('/api/souvenirs/:id/preferences', json, (request, response) => {
    try {
      response.json(request.db.setPreference(request.params.id, request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/heroes/preferences', (request, response) => {
    try {
      response.json(request.db.listHeroPreferences(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.put('/api/heroes/:id/preferences', json, (request, response) => {
    try {
      response.json(request.db.setHeroPreference(request.params.id, request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/goals', (request, response) => {
    try {
      response.json(request.db.listGoals(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/goals', json, (request, response) => {
    try {
      response.status(201).json(request.db.saveGoal(request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.put('/api/goals/:id', json, (request, response) => {
    try {
      response.json(request.db.updateGoal(request.params.id, request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.delete('/api/goals/:id', (request, response) => {
    try {
      response.json(request.db.deleteGoal(request.params.id, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/sessions', (request, response) => {
    try {
      response.json(request.db.listSessions(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/sessions', json, (request, response) => {
    try {
      response.status(201).json(request.db.saveSession(request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.delete('/api/sessions/:id', (request, response) => {
    try {
      response.json(request.db.deleteSession(request.params.id, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/account/snapshots', (request, response) => {
    try {
      response.json(request.db.listSnapshots(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/account/snapshots', json, (request, response) => {
    try {
      response.status(201).json(request.db.saveSnapshot(request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/filter-presets', (request, response) => {
    try {
      response.json(request.db.listPresets(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/filter-presets', json, (request, response) => {
    try {
      response.status(201).json(request.db.savePreset(request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.delete('/api/filter-presets/:id', (request, response) => {
    try {
      response.json(request.db.deletePreset(request.params.id, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/ui-preferences', (request, response) => {
    try {
      response.json(request.db.getPreferences(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.put('/api/ui-preferences', json, (request, response) => {
    try {
      response.json(request.db.setPreferences(request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/point-rule-profiles', (request, response) => {
    try {
      response.json(request.db.listRuleProfiles(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/point-rule-profiles', json, (request, response) => {
    try {
      response.status(201).json(request.db.saveRuleProfile(request.body, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.delete('/api/point-rule-profiles/:id', (request, response) => {
    try {
      response.json(request.db.deleteRuleProfile(request.params.id, profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/activity', (request, response) => {
    try {
      response.json(request.db.listHistory(profileId(request)))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/backup', (request, response) => response.json(request.db.backup()))
  app.post('/api/restore', json, (request, response) => {
    try {
      response.json(request.db.restore(request.body))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/database/integrity', (request, response) => {
    const result = request.db.integrityCheck()
    response.status(result.ok ? 200 : 500).json(result)
  })
  app.get('/api/catalog/validation', (request, response) => response.json(request.db.validateCatalog()))
  app.get('/api/catalog/diff', (request, response) => {
    try {
      response.json(catalogDiff(request.db))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/catalog/apply', (request, response) => {
    try {
      const currentFile = fileURLToPath(import.meta.url)
      const dataDirectory = path.resolve(path.dirname(currentFile), '..', 'data', 'v2')
      response.json(loadDataDirectory(dataDirectory, request.db))
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.post('/api/database/compact', (request, response) => response.json(request.db.compactDatabase()))
  app.post('/api/database/reset-collection', (request, response) => {
    try {
      response.json(request.db.resetCollectionProgress())
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })
  app.post('/api/database/reset-account', (request, response) => {
    try {
      response.json(request.db.resetAccount())
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.get('/api/share', (request, response) => {
    const backup = request.db.backup()
    response.json({
      generatedAt: backup.createdAt,
      account: backup.account,
      collection: {
        total: backup.souvenirs.length,
        completed: backup.souvenirs.filter((item) => item.completed).length,
      },
      heroes: backup.heroes.map((hero) => ({
        id: hero.id,
        name: hero.name,
        unlocked: hero.unlocked,
      })),
    })
  })

  app.post('/api/import/preview', express.text({ type: '*/*', limit: '5mb' }), (request, response) => {
    const format = request.query.format
    try {
      const parsed = parseImport(request.body, format)
      const existing = new Map(request.db.list().map((item) => [item.id, item]))
      const entries = parsed.items.map((item) => {
        const previous = existing.get(item.id)
        if (!previous) return { id: item.id, status: 'create', incoming: item }
        const conflict = JSON.stringify({
          name: previous.name,
          category: previous.category,
          description: previous.description,
          completed: previous.completed,
        }) !== JSON.stringify({
          name: item.name,
          category: item.category,
          description: item.description,
          completed: item.completed,
        })
        return { id: item.id, status: conflict ? 'conflict' : 'unchanged', current: previous, incoming: item }
      })
      response.json({
        entries,
        counts: {
          create: entries.filter((entry) => entry.status === 'create').length,
          conflict: entries.filter((entry) => entry.status === 'conflict').length,
          unchanged: entries.filter((entry) => entry.status === 'unchanged').length,
        },
        errors: parsed.errors,
      })
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.post('/api/import/apply', json, (request, response) => {
    try {
      const format = request.body?.format
      const parsed = parseImport(request.body?.source, format)
      const result = request.db.importWithResolution(parsed.items, request.body?.resolution)
      response.json({ ...result, errors: parsed.errors })
    } catch (error) {
      respondDatabaseError(response, error)
    }
  })

  app.use('/api', (request, response) => {
    response.status(404).json({ error: 'API route not found.' })
  })

  return app
}
