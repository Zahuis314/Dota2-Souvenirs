import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createSessionApi } from './session.js'
import { createDatabase } from '../server/sqlite-node.js'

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
  const { app, sessionFetch, db } = createSessionApi(database)
  const server = app.listen(0)
  context.after(() => {
    server.close()
    database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { database, baseUrl: `http://127.0.0.1:${address.port}`, sessionFetch, db }
}

test('profiles and per-profile planning data persist with validation and audit history', async (context) => {
  const { baseUrl, sessionFetch, db, database } = await startDatabase(context)

  const profileResponse = await sessionFetch(`${baseUrl}/api/profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'main', name: 'Main Account' }),
  })
  assert.equal(profileResponse.status, 201)
  assert.deepEqual(await profileResponse.json(), { id: 'main', name: 'Main Account', active: false })

  const activateProfile = await sessionFetch(`${baseUrl}/api/profiles/main/active`, { method: 'PUT' })
  assert.equal(activateProfile.status, 200)
  assert.equal((await sessionFetch(`${baseUrl}/api/account`).then((response) => response.json())).points, 1)
  const profilePoints = await sessionFetch(`${baseUrl}/api/account/points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 10 }),
  })
  assert.equal(profilePoints.status, 200)
  assert.equal((await profilePoints.json()).points, 11)
  const defaultProfileId = db.listProfiles().find((profile) => profile.id.startsWith('default-')).id
  await sessionFetch(`${baseUrl}/api/profiles/${defaultProfileId}/active`, { method: 'PUT' })
  assert.equal((await sessionFetch(`${baseUrl}/api/account`).then((response) => response.json())).points, 1)
  await sessionFetch(`${baseUrl}/api/profiles/main/active`, { method: 'PUT' })

  const preferenceResponse = await sessionFetch(`${baseUrl}/api/souvenirs/moon-token/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wishlist: true, priority: 4, notes: 'Save for the next patch.', group: 'Patch picks' }),
  })
  assert.equal(preferenceResponse.status, 200)
  assert.equal((await preferenceResponse.json()).priority, 4)

  const heroPreferenceResponse = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ group: 'Core', notes: 'Prioritize this hero.' }),
  })
  assert.equal(heroPreferenceResponse.status, 200)
  assert.equal((await sessionFetch(`${baseUrl}/api/heroes/preferences`).then((response) => response.json()))[0].group, 'Core')

  const invalidPreference = await sessionFetch(`${baseUrl}/api/souvenirs/moon-token/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wishlist: true, priority: 9 }),
  })
  assert.equal(invalidPreference.status, 400)

  const goalResponse = await sessionFetch(`${baseUrl}/api/goals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'complete-trinkets', name: 'Complete trinkets', targetCount: 20, category: 'Trinket' }),
  })
  assert.equal(goalResponse.status, 201)

  const sessionResponse = await sessionFetch(`${baseUrl}/api/sessions`, {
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

  const souvenirSessionResponse = await sessionFetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'session-2',
      durationMinutes: 30,
      pointsEarned: 0,
      heroId: 'arc_warden',
      souvenirIds: ['moon-token'],
      result: 'loss',
    }),
  })
  assert.equal(souvenirSessionResponse.status, 201)
  const unknownSouvenir = await sessionFetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'session-3', durationMinutes: 10, pointsEarned: 0, souvenirIds: ['missing-souvenir'], result: 'win' }),
  })
  assert.equal(unknownSouvenir.status, 400)

  const snapshotResponse = await sessionFetch(`${baseUrl}/api/account/snapshots`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'snapshot-1', level: 34, points: 36, nextUpgradeCost: 88 }),
  })
  assert.equal(snapshotResponse.status, 201)

  const presetResponse = await sessionFetch(`${baseUrl}/api/filter-presets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'wishlist', name: 'Wishlist', filters: { wishlist: true } }),
  })
  assert.equal(presetResponse.status, 201)

  const uiResponse = await sessionFetch(`${baseUrl}/api/ui-preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'dark', compact: true }),
  })
  assert.equal(uiResponse.status, 200)

  const preferences = await sessionFetch(`${baseUrl}/api/preferences`).then((response) => response.json())
  assert.deepEqual(preferences[0], {
    souvenirId: 'moon-token',
    wishlist: true,
    priority: 4,
    notes: 'Save for the next patch.',
    group: 'Patch picks',
  })
  assert.equal((await sessionFetch(`${baseUrl}/api/goals`).then((response) => response.json())).length, 1)
  const sessionList = await sessionFetch(`${baseUrl}/api/sessions`).then((response) => response.json())
  assert.equal(sessionList.length, 2)
  const withSouvenir = sessionList.find((session) => session.id === 'session-2')
  assert.equal(withSouvenir.heroName, 'Arc Warden')
  assert.deepEqual(withSouvenir.souvenirs, [{ id: 'moon-token', name: 'Moon Token' }])
  assert.equal((await sessionFetch(`${baseUrl}/api/account`).then((response) => response.json())).points, 46)
  const deleteSession = await sessionFetch(`${baseUrl}/api/sessions/session-1`, { method: 'DELETE' })
  assert.equal(deleteSession.status, 200)
  assert.deepEqual(await deleteSession.json(), { deleted: 'session-1', pointsRemoved: 35, balanceAfter: 11 })
  assert.equal((await sessionFetch(`${baseUrl}/api/account`).then((response) => response.json())).points, 11)
  assert.equal(database.raw.prepare('SELECT COUNT(*) FROM game_session_souvenirs WHERE session_id = ?').pluck().get('session-2'), 1)
  const deleteWithLinks = await sessionFetch(`${baseUrl}/api/sessions/session-2`, { method: 'DELETE' })
  assert.equal(deleteWithLinks.status, 200)
  assert.equal(database.raw.prepare('SELECT COUNT(*) FROM game_session_souvenirs WHERE session_id = ?').pluck().get('session-2'), 0)
  assert.equal((await sessionFetch(`${baseUrl}/api/account/snapshots`).then((response) => response.json())).length, 1)
  assert.equal((await sessionFetch(`${baseUrl}/api/filter-presets`).then((response) => response.json())).length, 1)
  assert.equal((await sessionFetch(`${baseUrl}/api/ui-preferences`).then((response) => response.json())).preferences.theme, 'dark')
  const ruleProfileResponse = await sessionFetch(`${baseUrl}/api/point-rule-profiles`, {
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
  assert.equal((await sessionFetch(`${baseUrl}/api/point-rule-profiles`).then((response) => response.json())).length, 1)
  const history = await sessionFetch(`${baseUrl}/api/activity`).then((response) => response.json())
  assert.ok(history.some((entry) => entry.entityType === 'game_session'))

  const deleteGoalResponse = await sessionFetch(`${baseUrl}/api/goals/complete-trinkets`, { method: 'DELETE' })
  assert.equal(deleteGoalResponse.status, 200)
  assert.deepEqual(await sessionFetch(`${baseUrl}/api/goals`).then((response) => response.json()), [])
})

test('backup restore, exports, integrity, validation, and catalog diff work', async (context) => {
  const { database, baseUrl, sessionFetch, db } = await startDatabase(context)
  db.createProfile({ id: 'backup-profile', name: 'Backup Profile' })
  db.setPreference('moon-token', { wishlist: true, priority: 3, notes: 'backup' })
  const backup = db.backup()

  const backupResponse = await sessionFetch(`${baseUrl}/api/backup`)
  assert.equal(backupResponse.status, 200)
  assert.equal((await backupResponse.json()).profiles.length, 2)

  const jsonExport = await sessionFetch(`${baseUrl}/api/export/full.json`)
  assert.equal(jsonExport.status, 200)
  assert.equal((await jsonExport.json()).version, 1)
  const csvExport = await sessionFetch(`${baseUrl}/api/export/full.csv`)
  assert.equal(csvExport.status, 200)
  assert.match(await csvExport.text(), /^table,data\r\n/)

  db.deleteProfile('backup-profile')
  assert.equal(db.listProfiles().length, 1)
  const restoreResponse = await sessionFetch(`${baseUrl}/api/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(backup),
  })
  assert.equal(restoreResponse.status, 200)
  assert.equal(db.listProfiles().some((profile) => profile.id === 'backup-profile'), true)
  assert.equal(db.listPreferences()[0].priority, 3)

  const integrity = await sessionFetch(`${baseUrl}/api/database/integrity`).then((response) => response.json())
  assert.equal(integrity.ok, true)
  assert.deepEqual(integrity.foreignKeyIssues, [])
  const validation = await sessionFetch(`${baseUrl}/api/catalog/validation`).then((response) => response.json())
  assert.equal(validation.valid, true)
  const diff = await sessionFetch(`${baseUrl}/api/catalog/diff`).then((response) => response.json())
  assert.equal(diff.source, 'data/v2/souvenirs.json')
  assert.ok(diff.counts.added > 0 || diff.counts.changed > 0 || diff.counts.removed > 0)
})

test('import preview reports conflicts and apply supports resolution', async (context) => {
  const { baseUrl, sessionFetch, db } = await startDatabase(context)
  const source = JSON.stringify([
    { id: 'moon-token', name: 'Moon Token Updated', category: 'Trinket', description: 'New' },
    { id: 'new-token', name: 'New Token', category: 'Keepsake' },
  ])

  const previewResponse = await sessionFetch(`${baseUrl}/api/import/preview?format=json`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: source,
  })

  test('catalog apply, maintenance, and share snapshot expose operational tools', async (context) => {
    const { database, baseUrl, sessionFetch, db } = await startDatabase(context)

    const shareResponse = await sessionFetch(`${baseUrl}/api/share`)
    assert.equal(shareResponse.status, 200)
    const share = await shareResponse.json()
    assert.equal(share.collection.total, 1)
    assert.equal(share.collection.completed, 0)

    const compactResponse = await sessionFetch(`${baseUrl}/api/database/compact`, { method: 'POST' })
    assert.equal(compactResponse.status, 200)
    assert.equal((await compactResponse.json()).compacted, true)

    db.setCompletion('moon-token', true)
    const resetCollection = await sessionFetch(`${baseUrl}/api/database/reset-collection`, { method: 'POST' })
    assert.equal(resetCollection.status, 200)
    assert.equal(db.list()[0].completed, false)

    db.addPoints(100)
    const resetAccount = await sessionFetch(`${baseUrl}/api/database/reset-account`, { method: 'POST' })
    assert.equal(resetAccount.status, 200)
    assert.deepEqual({
      level: db.getAccount().level,
      points: db.getAccount().points,
    }, { level: 34, points: 1 })
    assert.deepEqual(db.listPointTransactions(), [])

    const applyResponse = await sessionFetch(`${baseUrl}/api/catalog/apply`, { method: 'POST' })
    assert.equal(applyResponse.status, 200)
    assert.ok((await applyResponse.json()).souvenirCount > 1)
  })
  assert.equal(previewResponse.status, 200)
  const preview = await previewResponse.json()
  assert.deepEqual(preview.counts, { create: 1, conflict: 1, unchanged: 0 })

  const skipResponse = await sessionFetch(`${baseUrl}/api/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', source, resolution: 'skip' }),
  })
  assert.equal(skipResponse.status, 200)
  assert.deepEqual(await skipResponse.json(), { created: 1, updated: 0, skipped: 1, total: 2, errors: [] })

  const overwriteResponse = await sessionFetch(`${baseUrl}/api/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', source, resolution: 'overwrite' }),
  })
  assert.equal(overwriteResponse.status, 200)
  assert.equal((await overwriteResponse.json()).updated, 2)

  const invalidResolution = await sessionFetch(`${baseUrl}/api/import/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', source, resolution: 'replace' }),
  })
  assert.equal(invalidResolution.status, 400)
})

test('heroes can be marked completed separately from unlock state and survive backup', async (context) => {
  const { baseUrl, sessionFetch, db } = await startDatabase(context)

  const before = await sessionFetch(`${baseUrl}/api/heroes`).then((response) => response.json())
  assert.equal(before.find((hero) => hero.id === 'arc_warden').completed, false)

  const marked = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/completed`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(marked.status, 200)
  const savedHero = await marked.json()
  assert.equal(savedHero.id, 'arc_warden')
  assert.equal(savedHero.completed, true)
  assert.equal(savedHero.unlocked, false)

  const afterMark = await sessionFetch(`${baseUrl}/api/heroes`).then((response) => response.json())
  assert.equal(afterMark.find((hero) => hero.id === 'arc_warden').completed, true)

  const invalid = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/completed`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: 'yes' }),
  })
  assert.equal(invalid.status, 400)
  const missing = await sessionFetch(`${baseUrl}/api/heroes/no_such_hero/completed`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: true }),
  })
  assert.equal(missing.status, 404)

  const backup = db.backup()
  assert.equal(backup.heroes.find((hero) => hero.id === 'arc_warden').completed, true)
  const clearedBackup = { ...backup, heroes: backup.heroes.map((hero) => ({ ...hero, completed: false })) }
  const clearResponse = await sessionFetch(`${baseUrl}/api/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(clearedBackup),
  })
  assert.equal(clearResponse.status, 200)
  const restoreCompletedResponse = await sessionFetch(`${baseUrl}/api/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(backup),
  })
  assert.equal(restoreCompletedResponse.status, 200)
  const restored = db.listHeroes().find((hero) => hero.id === 'arc_warden')
  assert.equal(restored.completed, true)
  assert.equal(restored.unlocked, false)

  const unmark = await sessionFetch(`${baseUrl}/api/heroes/arc_warden/completed`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: false }),
  })
  assert.equal((await unmark.json()).completed, false)
})

test('game sessions can be edited with points, hero, souvenirs and audit kept consistent', async (context) => {
  const { database, baseUrl, sessionFetch, db } = await startDatabase(context)
  const post = (id, body) => sessionFetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, ...body }),
  })
  const put = (id, body) => sessionFetch(`${baseUrl}/api/sessions/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const points = () => sessionFetch(`${baseUrl}/api/account`).then((response) => response.json()).then((account) => account.points)

  assert.equal((await post('edit-1', { durationMinutes: 40, pointsEarned: 30, result: 'win', souvenirIds: ['moon-token'] })).status, 201)
  assert.equal(database.raw.prepare("SELECT completed FROM user_souvenirs WHERE souvenir_id = 'moon-token'").pluck().get(), 1)
  const startedAt = database.raw.prepare('SELECT started_at FROM game_sessions WHERE id = ?').pluck().get('edit-1')
  const startingPoints = await points()

  const raised = await put('edit-1', {
    startedAt,
    durationMinutes: 50,
    pointsEarned: 45,
    result: 'loss',
    notes: 'Corrected',
    heroId: 'arc_warden',
    souvenirIds: [],
  })
  assert.equal(raised.status, 200)
  assert.equal((await raised.json()).balanceAfter, startingPoints + 15)
  assert.equal(await points(), startingPoints + 15)
  const row = database.raw.prepare('SELECT duration_minutes, points_earned, result, notes, hero_id, started_at FROM game_sessions WHERE id = ?').get('edit-1')
  assert.deepEqual({ ...row }, { duration_minutes: 50, points_earned: 45, result: 'loss', notes: 'Corrected', hero_id: 'arc_warden', started_at: startedAt })
  assert.equal(database.raw.prepare('SELECT COUNT(*) FROM game_session_souvenirs WHERE session_id = ?').pluck().get('edit-1'), 0)

  const lowered = await put('edit-1', { startedAt, durationMinutes: 50, pointsEarned: 10, result: 'win', souvenirIds: ['moon-token'] })
  assert.equal(lowered.status, 200)
  assert.equal(await points(), startingPoints - 20)
  assert.equal(database.raw.prepare('SELECT COUNT(*) FROM game_session_souvenirs WHERE session_id = ?').pluck().get('edit-1'), 1)
  assert.equal(database.raw.prepare("SELECT COUNT(*) FROM account_point_transactions WHERE action_type = 'session_updated'").pluck().get(), 2)

  assert.equal((await put('edit-1', { startedAt, durationMinutes: 50, pointsEarned: 0, souvenirIds: ['missing'] })).status, 400)
  assert.equal((await put('edit-1', { startedAt, durationMinutes: 50, pointsEarned: 0, heroId: 'no_such_hero' })).status, 400)
  assert.equal((await put('edit-1', { startedAt, durationMinutes: -1, pointsEarned: 0 })).status, 400)
  const missing = await put('no-such-session', { startedAt, durationMinutes: 10, pointsEarned: 0 })
  assert.equal(missing.status, 400)
  assert.match((await missing.json()).error, /not found/)
  assert.equal(await points(), startingPoints - 20)

  assert.equal((await post('edit-2', { durationMinutes: 10, pointsEarned: 5, result: 'win' })).status, 201)
  database.raw.prepare('UPDATE profile_accounts SET points = 2 WHERE profile_id = (SELECT profile_id FROM game_sessions WHERE id = ?)').run('edit-2')
  const blocked = await put('edit-2', { startedAt, durationMinutes: 10, pointsEarned: 0 })
  assert.equal(blocked.status, 400)
  assert.match((await blocked.json()).error, /already been spent/)
})

test('a won session at difficulty 5 or more completes its hero', async (context) => {
  const { database, baseUrl, sessionFetch } = await startDatabase(context)
  const post = (id, body) => sessionFetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, durationMinutes: 40, pointsEarned: 0, heroId: 'arc_warden', ...body }),
  })
  const completed = () => database.raw.prepare("SELECT completed FROM user_heroes WHERE hero_id = 'arc_warden'").pluck().get()

  assert.equal((await post('hard-loss', { result: 'loss', difficulty: 5 })).status, 201)
  assert.equal(completed(), undefined)
  assert.equal((await post('easy-win', { result: 'win', difficulty: 4 })).status, 201)
  assert.equal(completed(), undefined)
  assert.equal((await post('hard-win', { result: 'win', difficulty: 5 })).status, 201)
  assert.equal(completed(), 1)

  database.raw.prepare("UPDATE user_heroes SET completed = 0 WHERE hero_id = 'arc_warden'").run()
  const edited = await sessionFetch(`${baseUrl}/api/sessions/easy-win`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ startedAt: database.raw.prepare('SELECT started_at FROM game_sessions WHERE id = ?').pluck().get('easy-win'), durationMinutes: 40, pointsEarned: 0, result: 'win', difficulty: 5, heroId: 'arc_warden', souvenirIds: [] }),
  })
  assert.equal(edited.status, 200)
  assert.equal(completed(), 1)
})
