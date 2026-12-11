import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createApi } from '../server/app.js'
import { createDatabase } from '../server/db.js'

test('import, completion save, export, and updates persist in SQLite', async (context) => {
  const database = createDatabase(':memory:')
  const server = createApi(database).listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const importResponse = await fetch(`${baseUrl}/api/import?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify([{ id: 'moon-token', name: 'Moon Token', category: 'Trinket' }]),
  })
  assert.equal(importResponse.status, 200)
  assert.deepEqual(await importResponse.json(), { created: 1, updated: 0, total: 1, errors: [] })

  const saveResponse = await fetch(`${baseUrl}/api/souvenirs/moon-token/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(saveResponse.status, 200)
  assert.equal((await saveResponse.json()).completed, true)

  const updateResponse = await fetch(`${baseUrl}/api/import?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify([{ id: 'moon-token', name: 'Moon Token Updated', category: 'Keepsake' }]),
  })
  assert.deepEqual(await updateResponse.json(), { created: 0, updated: 1, total: 1, errors: [] })

  const listResponse = await fetch(`${baseUrl}/api/souvenirs`)
  assert.deepEqual(await listResponse.json(), [{
    id: 'moon-token',
    name: 'Moon Token Updated',
    category: 'Keepsake',
    primaryCategory: 'Keepsake',
    description: '',
    completed: true,
    iconUrl: '',
    poolType: '',
    tags: [],
    heroes: [],
  }])

  const exportResponse = await fetch(`${baseUrl}/api/export?format=csv`)
  assert.equal(exportResponse.status, 200)
  assert.match(await exportResponse.text(), /moon-token,Moon Token Updated,Keepsake,,true/)
})

test('completion endpoint validates input and reports missing entries', async (context) => {
  const database = createDatabase(':memory:')
  const server = createApi(database).listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const invalid = await fetch(`${baseUrl}/api/souvenirs/missing/completion`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: 'yes' }),
  })
  assert.equal(invalid.status, 400)

  const missing = await fetch(`${baseUrl}/api/souvenirs/missing/completion`, {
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
  const item = {
    id: 'sample-relic',
    name: 'Sample Relic',
    category: 'Control',
    description: '',
    completed: false,
    sourceData: { mainHeroes: ['arc_warden'], flexHeroes: [] },
  }
  database.loadCatalog([item], [hero])
  const server = createApi(database).listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`

  const initialHeroes = await fetch(`${baseUrl}/api/heroes`).then((response) => response.json())
  assert.equal(initialHeroes[0].unlocked, false)
  const initiallyLocked = await fetch(`${baseUrl}/api/souvenirs`).then((response) => response.json())
  assert.equal(initiallyLocked[0].heroes[0].unlocked, false)

  const partialBatch = await fetch(`${baseUrl}/api/heroes/unlocked`, {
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

  const batchResponse = await fetch(`${baseUrl}/api/heroes/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ heroes: [{ id: 'arc_warden', unlocked: true }] }),
  })
  assert.equal(batchResponse.status, 200)
  assert.equal((await batchResponse.json())[0].unlocked, true)
  const unlockResponse = await fetch(`${baseUrl}/api/heroes/arc_warden/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: true }),
  })
  assert.equal(unlockResponse.status, 200)
  assert.equal((await unlockResponse.json()).unlocked, true)
  const unlockedSouvenir = await fetch(`${baseUrl}/api/souvenirs`).then((response) => response.json())
  assert.equal(unlockedSouvenir[0].heroes[0].unlocked, true)

  database.loadCatalog([item], [hero])
  assert.equal(database.listHeroes()[0].unlocked, true)

  const lockResponse = await fetch(`${baseUrl}/api/heroes/arc_warden/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: false }),
  })
  assert.equal(lockResponse.status, 200)
  assert.equal((await lockResponse.json()).unlocked, false)

  const invalidResponse = await fetch(`${baseUrl}/api/heroes/arc_warden/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: 'true' }),
  })
  assert.equal(invalidResponse.status, 400)
  const missingResponse = await fetch(`${baseUrl}/api/heroes/missing/unlocked`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unlocked: true }),
  })
  assert.equal(missingResponse.status, 404)
})
