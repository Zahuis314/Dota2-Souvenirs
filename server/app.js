import express from 'express'
import { parseImport, serializeCsv } from './catalog.js'

export function createApi(database) {
  const app = express()

  app.get('/api/account', (_request, response) => {
    response.json(database.getAccount())
  })

  app.get('/api/account/transactions', (_request, response) => {
    response.json(database.listPointTransactions())
  })

  app.post('/api/account/transactions/:id/reverse', (request, response) => {
    const id = Number(request.params.id)
    if (!Number.isSafeInteger(id) || id <= 0) {
      return response.status(400).json({ error: 'Transaction id must be a positive integer.' })
    }
    const result = database.reversePointTransaction(id)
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
    const maxLevel = database.getAccount().maxLevel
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
    return response.json(database.setAccount({ level, points, nextUpgradeCost }))
  })

  app.post('/api/account/points', express.json({ limit: '10kb' }), (request, response) => {
    const amount = request.body?.amount
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000) {
      return response.status(400).json({ error: 'amount must be a positive integer no greater than 1000000.' })
    }
    const account = database.addPoints(amount)
    if (!account) return response.status(409).json({ error: 'The account point balance is too large to update.' })
    return response.json(account)
  })

  app.post('/api/account/upgrade', express.json({ limit: '10kb' }), (_request, response) => {
    const result = database.upgradeAccount()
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
    return response.json(database.setGameRewards({ pointsPerWin, pointsPerLoss, averageMatchMinutes }))
  })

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

    const result = database.setHeroesUnlocked(updates)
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
    const result = database.setHeroUnlocked(request.params.id, request.body.unlocked)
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
