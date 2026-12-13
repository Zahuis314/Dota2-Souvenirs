import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { createSessionApi } from './session.js'
import { createDatabase } from '../server/db.js'

test('database startup backfills missing completion times and history', (context) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'souvenir-completion-history-'))
  const filename = path.join(directory, 'souvenirs.sqlite')
  let database
  context.after(() => {
    database?.close()
    rmSync(directory, { recursive: true, force: true })
  })

  database = createDatabase(filename)
  database.upsert([
    { id: 'known-date', name: 'Known date', category: 'Test', description: '', completed: false, sourceData: {} },
    { id: 'missing-later', name: 'Missing later', category: 'Test', description: '', completed: false, sourceData: {} },
    { id: 'missing-earlier', name: 'Missing earlier', category: 'Test', description: '', completed: false, sourceData: {} },
  ])
  for (const id of ['known-date', 'missing-later', 'missing-earlier']) {
    database.setCompletion(id, true)
  }
  database.close()

  const legacyDatabase = new Database(filename)
  legacyDatabase.prepare(`
    UPDATE souvenirs SET collected_at = ?, updated_at = ? WHERE id = ?
  `).run('2024-01-15T12:00:00Z', '2024-01-15 12:00:00', 'known-date')
  legacyDatabase.prepare(`
    UPDATE souvenirs SET collected_at = NULL, updated_at = ? WHERE id = ?
  `).run('2025-02-01 12:00:00', 'missing-later')
  legacyDatabase.prepare(`
    UPDATE souvenirs SET collected_at = NULL, updated_at = ? WHERE id = ?
  `).run('2023-12-01 12:00:00', 'missing-earlier')
  legacyDatabase.prepare(`
    DELETE FROM activity_history WHERE entity_type = 'souvenir_completion'
  `).run()
  legacyDatabase.close()

  database = createDatabase(filename)

  const collectedAtById = new Map(database.list().map((item) => [item.id, item.collectedAt]))
  assert.equal(collectedAtById.get('missing-later'), '2024-01-15T12:00:00Z')
  assert.equal(collectedAtById.get('missing-earlier'), '2023-12-01 12:00:00')
  const history = database.listHistory().filter((entry) => entry.entityType === 'souvenir_completion')
  assert.equal(history.length, 3)
  assert.equal(history.find((entry) => entry.entityId === 'missing-later')?.createdAt, '2024-01-15T12:00:00Z')
  assert.equal(history.find((entry) => entry.entityId === 'missing-earlier')?.createdAt, '2023-12-01 12:00:00')
})

test('import, completion save, export, and updates persist in SQLite', async (context) => {
  const database = createDatabase(':memory:')
  const { app, sessionFetch } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const importResponse = await sessionFetch(`${baseUrl}/api/import?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify([{ id: 'moon-token', name: 'Moon Token', category: 'Trinket' }]),
  })
  assert.equal(importResponse.status, 200)
  assert.deepEqual(await importResponse.json(), { created: 1, updated: 0, total: 1, errors: [] })

  const saveResponse = await sessionFetch(`${baseUrl}/api/souvenirs/moon-token/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(saveResponse.status, 200)
  const savedItem = await saveResponse.json()
  assert.equal(savedItem.completed, true)
  const completionHistory = await sessionFetch(`${baseUrl}/api/activity`).then((response) => response.json())
  assert.ok(completionHistory.some((entry) =>
    entry.entityType === 'souvenir_completion'
    && entry.entityId === 'moon-token'
    && entry.action === 'marked_collected',
  ))
  assert.match(savedItem.collectedAt, /^\d{4}-\d{2}-\d{2}T/)

  const repeatedSaveResponse = await sessionFetch(`${baseUrl}/api/souvenirs/moon-token/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(repeatedSaveResponse.status, 200)
  assert.equal((await repeatedSaveResponse.json()).collectedAt, savedItem.collectedAt)

  const updateResponse = await sessionFetch(`${baseUrl}/api/import?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify([{ id: 'moon-token', name: 'Moon Token Updated', category: 'Keepsake' }]),
  })
  assert.deepEqual(await updateResponse.json(), { created: 0, updated: 1, total: 1, errors: [] })

  const listResponse = await sessionFetch(`${baseUrl}/api/souvenirs`)
  const [listedItem] = await listResponse.json()
  assert.deepEqual(
    { ...listedItem, collectedAt: '<timestamp>' },
    {
      id: 'moon-token',
      name: 'Moon Token Updated',
      category: 'Keepsake',
      primaryCategory: 'Keepsake',
      description: '',
      completed: true,
      collectedAt: '<timestamp>',
      iconUrl: '',
      poolType: '',
      tags: [],
      heroes: [],
    },
  )
  assert.equal(listedItem.collectedAt, savedItem.collectedAt)

  const exportResponse = await sessionFetch(`${baseUrl}/api/export?format=csv`)
  assert.equal(exportResponse.status, 200)
  assert.match(await exportResponse.text(), /moon-token,Moon Token Updated,Keepsake,,true/)

  const uncollectResponse = await sessionFetch(`${baseUrl}/api/souvenirs/moon-token/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: false }),
  })
  assert.equal(uncollectResponse.status, 200)
  assert.equal((await uncollectResponse.json()).collectedAt, null)
})

test('completion endpoint validates input and reports missing entries', async (context) => {
  const database = createDatabase(':memory:')
  const { app, sessionFetch } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const invalid = await sessionFetch(`${baseUrl}/api/souvenirs/missing/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: 'yes' }),
  })
  assert.equal(invalid.status, 400)

  const missing = await sessionFetch(`${baseUrl}/api/souvenirs/missing/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(missing.status, 404)
})

test('hero unlock state persists and is reflected by linked souvenirs', async (context) => {
  const database = createDatabase(':memory:')
  const hero = {
    id: 'arc_warden',
    name: 'Arc Warden',
    tier: 'starter',
    iconUrl: '/icons/heroes/arc_warden.png',
  }
  const secondHero = {
    id: 'lion',
    name: 'Lion',
    tier: 'starter',
    iconUrl: '/icons/heroes/lion.png',
  }
  const item = {
    id: 'sample-relic',
    name: 'Sample Relic',
    category: 'Control',
    description: '',
    completed: false,
    sourceData: { mainHeroes: ['arc_warden'], flexHeroes: [] },
  }
  database.loadCatalog([item], [hero, secondHero])
  const { app, sessionFetch } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const initialHeroes = await sessionFetch(`${baseUrl}/api/heroes`).then((response) => response.json())
  assert.equal(initialHeroes[0].unlocked, false)
  const initiallyLocked = await sessionFetch(`${baseUrl}/api/souvenirs`).then((response) => response.json())
  assert.equal(initiallyLocked[0].heroes[0].unlocked, false)

  const partialBatch = await sessionFetch(`${baseUrl}/api/heroes/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      heroes: [
        { id: 'arc_warden', unlocked: true },
        { id: 'missing', unlocked: true },
      ],
    }),
  })
  assert.equal(partialBatch.status, 404)
  assert.equal(database.listHeroes()[0].unlocked, false)

  const batchResponse = await sessionFetch(`${baseUrl}/api/heroes/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      heroes: [
        { id: 'arc_warden', unlocked: true },
        { id: 'lion', unlocked: true },
      ],
    }),
  })
  assert.equal(batchResponse.status, 409)
  assert.deepEqual(database.listHeroes().map((entry) => entry.unlocked), [false, false])
  assert.deepEqual(await batchResponse.json(), {
    error: 'Not enough points to unlock the selected heroes.',
    requiredPoints: 200,
    availablePoints: 1,
  })

  const pointsResponse = await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 199 }),
  })
  assert.equal(pointsResponse.status, 200)
  assert.equal((await pointsResponse.json()).points, 200)

  const successfulBatch = await sessionFetch(`${baseUrl}/api/heroes/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      heroes: [
        { id: 'arc_warden', unlocked: true },
        { id: 'lion', unlocked: true },
      ],
    }),
  })
  assert.equal(successfulBatch.status, 200)
  const batchResult = await successfulBatch.json()
  assert.equal(batchResult.heroes.length, 2)
  assert.equal(batchResult.pointsSpent, 200)
  assert.equal(batchResult.account.points, 0)
  assert.equal(batchResult.heroes[0].unlocked, true)

  const unlockResponse = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: true }),
  })
  assert.equal(unlockResponse.status, 200)
  assert.equal((await unlockResponse.json()).hero.unlocked, true)
  assert.equal(database.getAccount().points, 0)
  const unlockedSouvenir = await sessionFetch(`${baseUrl}/api/souvenirs`).then((response) => response.json())
  assert.equal(unlockedSouvenir[0].heroes[0].unlocked, true)

  database.loadCatalog([item], [hero])
  assert.equal(database.listHeroes()[0].unlocked, true)

  const lockResponse = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: false }),
  })
  assert.equal(lockResponse.status, 200)
  assert.equal((await lockResponse.json()).hero.unlocked, false)
  assert.equal(database.getAccount().points, 0)

  const invalidResponse = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: 'true' }),
  })
  assert.equal(invalidResponse.status, 400)
  const missingResponse = await sessionFetch(`${baseUrl}/api/heroes/missing/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: true }),
  })
  assert.equal(missingResponse.status, 404)
})

test('account points fund upgrades with rising costs and enforce the level cap', async (context) => {
  const database = createDatabase(':memory:')
  const { app, sessionFetch } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const initialAccount = await sessionFetch(`${baseUrl}/api/account`).then((response) => response.json())
  assert.deepEqual(initialAccount, {
    level: 34,
    points: 1,
    nextUpgradeCost: 88,
    maxLevel: 80,
    heroUnlockCost: 100,
    pointsPerWin: 0,
    pointsPerLoss: 0,
    averageMatchMinutes: 40,
  })

  const insufficientUpgrade = await sessionFetch(`${baseUrl}/api/account/upgrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(insufficientUpgrade.status, 409)

  const invalidPoints = await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 1.5 }),
  })
  assert.equal(invalidPoints.status, 400)

  const addPointsResponse = await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 87 }),
  })
  assert.equal(addPointsResponse.status, 200)
  assert.equal((await addPointsResponse.json()).points, 88)

  const firstUpgrade = await sessionFetch(`${baseUrl}/api/account/upgrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(firstUpgrade.status, 200)
  assert.deepEqual(await firstUpgrade.json(), {
    account: {
      level: 35,
      points: 0,
      nextUpgradeCost: 90,
      maxLevel: 80,
      heroUnlockCost: 100,
      pointsPerWin: 0,
      pointsPerLoss: 0,
      averageMatchMinutes: 40,
    },
    cost: 88,
  })

  await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 1000000 }),
  })
  for (let level = 35; level < 80; level += 1) {
    const response = await sessionFetch(`${baseUrl}/api/account/upgrade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(response.status, 200)
  }
  const maxLevelAccount = await sessionFetch(`${baseUrl}/api/account`).then((response) => response.json())
  assert.equal(maxLevelAccount.level, 80)
  assert.equal(maxLevelAccount.nextUpgradeCost, null)

  const maxLevelUpgrade = await sessionFetch(`${baseUrl}/api/account/upgrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(maxLevelUpgrade.status, 409)
})

test('account settings and game reward assumptions can be saved', async (context) => {
  const database = createDatabase(':memory:')
  const { app, sessionFetch } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const updateAccount = await sessionFetch(`${baseUrl}/api/account`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: 36, points: 250, nextUpgradeCost: 123 }),
  })
  assert.equal(updateAccount.status, 200)
  assert.deepEqual(await updateAccount.json(), {
    level: 36,
    points: 250,
    nextUpgradeCost: 123,
    maxLevel: 80,
    heroUnlockCost: 100,
    pointsPerWin: 0,
    pointsPerLoss: 0,
    averageMatchMinutes: 40,
  })

  const manualUpgrade = await sessionFetch(`${baseUrl}/api/account/upgrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(manualUpgrade.status, 200)
  assert.deepEqual(await manualUpgrade.json(), {
    account: {
      level: 37,
      points: 127,
      nextUpgradeCost: 125,
      maxLevel: 80,
      heroUnlockCost: 100,
      pointsPerWin: 0,
      pointsPerLoss: 0,
      averageMatchMinutes: 40,
    },
    cost: 123,
  })

  const updateRewards = await sessionFetch(`${baseUrl}/api/account/game-rewards`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pointsPerWin: 35, pointsPerLoss: 12, averageMatchMinutes: 42.5 }),
  })
  assert.equal(updateRewards.status, 200)
  const account = await updateRewards.json()
  assert.equal(account.pointsPerWin, 35)
  assert.equal(account.pointsPerLoss, 12)
  assert.equal(account.averageMatchMinutes, 42.5)

  const invalidRewards = await sessionFetch(`${baseUrl}/api/account/game-rewards`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pointsPerWin: -1, pointsPerLoss: 12, averageMatchMinutes: 42.5 }),
  })
  assert.equal(invalidRewards.status, 400)

  const invalidMatchTime = await sessionFetch(`${baseUrl}/api/account/game-rewards`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pointsPerWin: 35, pointsPerLoss: 12, averageMatchMinutes: 0 }),
  })
  assert.equal(invalidMatchTime.status, 400)
})

test('point history records changes and reverses account effects atomically', async (context) => {
  const database = createDatabase(':memory:')
  const { app, sessionFetch } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const initialHistory = await sessionFetch(`${baseUrl}/api/account/transactions`).then((response) => response.json())
  assert.deepEqual(initialHistory, [])

  const addResponse = await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 100 }),
  })
  assert.equal(addResponse.status, 200)
  let history = await sessionFetch(`${baseUrl}/api/account/transactions`).then((response) => response.json())
  assert.equal(history[0].actionType, 'points_added')
  assert.equal(history[0].pointsDelta, 100)
  assert.equal(history[0].balanceAfter, 101)

  const reverseAdd = await sessionFetch(`${baseUrl}/api/account/transactions/${history[0].id}/reverse`, {
    method: 'POST',
  })
  assert.equal(reverseAdd.status, 200)
  assert.equal((await reverseAdd.json()).account.points, 1)
  history = await sessionFetch(`${baseUrl}/api/account/transactions`).then((response) => response.json())
  assert.equal(history[0].actionType, 'reversal')
  assert.equal(history[0].reversible, false)
  assert.equal(history[1].reversed, true)

  const secondAdd = await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 100 }),
  })
  assert.equal(secondAdd.status, 200)
  const manualUpdate = await sessionFetch(`${baseUrl}/api/account`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: 35, points: 250, nextUpgradeCost: 90 }),
  })
  assert.equal(manualUpdate.status, 200)
  history = await sessionFetch(`${baseUrl}/api/account/transactions`).then((response) => response.json())
  const manualTransaction = history.find((transaction) => transaction.actionType === 'manual_adjustment')
  assert.equal(manualTransaction.pointsDelta, 149)
  const reverseManual = await sessionFetch(`${baseUrl}/api/account/transactions/${manualTransaction.id}/reverse`, {
    method: 'POST',
  })
  assert.equal(reverseManual.status, 200)
  const restoredAccount = (await reverseManual.json()).account
  assert.equal(restoredAccount.level, 34)
  assert.equal(restoredAccount.points, 101)
  assert.equal(restoredAccount.nextUpgradeCost, 88)

  const upgrade = await sessionFetch(`${baseUrl}/api/account/upgrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(upgrade.status, 200)
  history = await sessionFetch(`${baseUrl}/api/account/transactions`).then((response) => response.json())
  const upgradeTransaction = history.find((transaction) => transaction.actionType === 'upgrade')
  const reverseUpgrade = await sessionFetch(`${baseUrl}/api/account/transactions/${upgradeTransaction.id}/reverse`, {
    method: 'POST',
  })
  assert.equal(reverseUpgrade.status, 200)
  const upgradedAccount = (await reverseUpgrade.json()).account
  assert.equal(upgradedAccount.level, 34)
  assert.equal(upgradedAccount.points, 101)

  database.loadCatalog([], [{
    id: 'arc_warden',
    name: 'Arc Warden',
    tier: 'starter',
    iconUrl: '',
  }])
  const unlock = await sessionFetch(`${baseUrl}/api/heroes/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ heroes: [{ id: 'arc_warden', unlocked: true }] }),
  })
  assert.equal(unlock.status, 200)
  history = await sessionFetch(`${baseUrl}/api/account/transactions`).then((response) => response.json())
  const unlockTransaction = history.find((transaction) => transaction.actionType === 'hero_unlock')
  const reverseUnlock = await sessionFetch(`${baseUrl}/api/account/transactions/${unlockTransaction.id}/reverse`, {
    method: 'POST',
  })
  assert.equal(reverseUnlock.status, 200)
  assert.equal(database.listHeroes()[0].unlocked, false)
  assert.equal((await reverseUnlock.json()).account.points, 101)

  const alreadyReversed = await sessionFetch(`${baseUrl}/api/account/transactions/${unlockTransaction.id}/reverse`, {
    method: 'POST',
  })
  assert.equal(alreadyReversed.status, 409)
})
