import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createApi } from '../server/app.js'
import { createDatabase } from '../server/db.js'

async function startDatabase(context) {
  const database = createDatabase(':memory:')
  database.loadCatalog([{
    id: 'moon-token',
    name: 'Moon Token',
    category: 'Trinket',
    description: '',
    completed: false,
    sourceData: { mainHeroes: ['arc_warden'] },
  }], [{
    id: 'arc_warden',
    name: 'Arc Warden',
    tier: 'starter',
    iconUrl: '/icons/arc_warden.png',
  }])
  const server = createApi(database).listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { database, baseUrl: `http://127.0.0.1:${address.port}` }
}

test('profiles and per-profile planning data persist with validation and audit history', async (context) => {
  const { baseUrl } = await startDatabase(context)

  const profileResponse = await fetch(`${baseUrl}/api/profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'main', name: 'Main Account' }),
  })
  assert.equal(profileResponse.status, 201)
  assert.deepEqual(await profileResponse.json(), { id: 'main', name: 'Main Account', active: false })

  const preferenceResponse = await fetch(`${baseUrl}/api/souvenirs/moon-token/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wishlist: true, priority: 4, notes: 'Save for the next patch.', group: 'Patch picks' }),
  })
  assert.equal(preferenceResponse.status, 200)
  assert.equal((await preferenceResponse.json()).priority, 4)

  const invalidPreference = await fetch(`${baseUrl}/api/souvenirs/moon-token/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wishlist: true, priority: 9 }),
  })
  assert.equal(invalidPreference.status, 400)

  const goalResponse = await fetch(`${baseUrl}/api/goals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'complete-trinkets', name: 'Complete trinkets', targetCount: 20, category: 'Trinket' }),
  })
  assert.equal(goalResponse.status, 201)

  const sessionResponse = await fetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'session-1',
      durationMinutes: 42,
      pointsEarned: 35,
      heroId: 'arc_warden',
      result: 'win',
    }),
  })
  assert.equal(sessionResponse.status, 201)

  const snapshotResponse = await fetch(`${baseUrl}/api/account/snapshots`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'snapshot-1', level: 34, points: 36, nextUpgradeCost: 88 }),
  })
  assert.equal(snapshotResponse.status, 201)

  const presetResponse = await fetch(`${baseUrl}/api/filter-presets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'wishlist', name: 'Wishlist', filters: { wishlist: true } }),
  })
  assert.equal(presetResponse.status, 201)

  const uiResponse = await fetch(`${baseUrl}/api/ui-preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'dark', compact: true }),
  })
  assert.equal(uiResponse.status, 200)

  const preferences = await fetch(`${baseUrl}/api/preferences`).then((response) => response.json())
  assert.deepEqual(preferences[0], {
    souvenirId: 'moon-token',
    wishlist: true,
    priority: 4,
    notes: 'Save for the next patch.',
    group: 'Patch picks',
  })
  assert.equal((await fetch(`${baseUrl}/api/goals`).then((response) => response.json())).length, 1)
  assert.equal((await fetch(`${baseUrl}/api/sessions`).then((response) => response.json())).length, 1)
  assert.equal((await fetch(`${baseUrl}/api/account`).then((response) => response.json())).points, 36)
  assert.equal((await fetch(`${baseUrl}/api/account/snapshots`).then((response) => response.json())).length, 1)
  assert.equal((await fetch(`${baseUrl}/api/filter-presets`).then((response) => response.json())).length, 1)
  assert.equal((await fetch(`${baseUrl}/api/ui-preferences`).then((response) => response.json())).preferences.theme, 'dark')
  const ruleProfileResponse = await fetch(`${baseUrl}/api/point-rule-profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'standard',
      name: 'Standard',
      pointsPerWin: 35,
      pointsPerLoss: 12,
      averageMatchMinutes: 42,
    }),
  })
  assert.equal(ruleProfileResponse.status, 201)
  assert.equal((await fetch(`${baseUrl}/api/point-rule-profiles`).then((response) => response.json())).length, 1)
  const history = await fetch(`${baseUrl}/api/activity`).then((response) => response.json())
  assert.ok(history.some((entry) => entry.entityType === 'game_session'))
})

test('backup restore, exports, integrity, validation, and catalog diff work', async (context) => {
  const { database, baseUrl } = await startDatabase(context)
  database.createProfile({ id: 'backup-profile', name: 'Backup Profile' })
  database.setPreference('moon-token', { wishlist: true, priority: 3, notes: 'backup' })
  const backup = database.backup()

  const backupResponse = await fetch(`${baseUrl}/api/backup`)
  assert.equal(backupResponse.status, 200)
  assert.equal((await backupResponse.json()).profiles.length, 2)

  const jsonExport = await fetch(`${baseUrl}/api/export/full.json`)
  assert.equal(jsonExport.status, 200)
  assert.equal((await jsonExport.json()).version, 1)
  const csvExport = await fetch(`${baseUrl}/api/export/full.csv`)
  assert.equal(csvExport.status, 200)
  assert.match(await csvExport.text(), /^table,data\r\n/)

  database.deleteProfile('backup-profile')
  assert.equal(database.listProfiles().length, 1)
  const restoreResponse = await fetch(`${baseUrl}/api/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(backup),
  })
  assert.equal(restoreResponse.status, 200)
  assert.equal(database.listProfiles().some((profile) => profile.id === 'backup-profile'), true)
  assert.equal(database.listPreferences()[0].priority, 3)

  const integrity = await fetch(`${baseUrl}/api/database/integrity`).then((response) => response.json())
  assert.equal(integrity.ok, true)
  assert.deepEqual(integrity.foreignKeyIssues, [])
  const validation = await fetch(`${baseUrl}/api/catalog/validation`).then((response) => response.json())
  assert.equal(validation.valid, true)
  const diff = await fetch(`${baseUrl}/api/catalog/diff`).then((response) => response.json())
  assert.equal(diff.source, 'data/v2/souvenirs.json')
  assert.ok(diff.counts.added > 0 || diff.counts.changed > 0 || diff.counts.removed > 0)
})

test('import preview reports conflicts and apply supports resolution', async (context) => {
  const { baseUrl } = await startDatabase(context)
  const source = JSON.stringify([
    { id: 'moon-token', name: 'Moon Token Updated', category: 'Trinket', description: 'New' },
    { id: 'new-token', name: 'New Token', category: 'Keepsake' },
  ])

  const previewResponse = await fetch(`${baseUrl}/api/import/preview?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: source,
  })
  assert.equal(previewResponse.status, 200)
  const preview = await previewResponse.json()
  assert.deepEqual(preview.counts, { create: 1, conflict: 1, unchanged: 0 })

  const skipResponse = await fetch(`${baseUrl}/api/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', source, resolution: 'skip' }),
  })
  assert.equal(skipResponse.status, 200)
  assert.deepEqual(await skipResponse.json(), { created: 1, updated: 0, skipped: 1, total: 2, errors: [] })

  const overwriteResponse = await fetch(`${baseUrl}/api/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', source, resolution: 'overwrite' }),
  })
  assert.equal(overwriteResponse.status, 200)
  assert.equal((await overwriteResponse.json()).updated, 2)

  const invalidResolution = await fetch(`${baseUrl}/api/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', source, resolution: 'replace' }),
  })
  assert.equal(invalidResolution.status, 400)
})
