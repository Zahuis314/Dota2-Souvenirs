import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { initializeDatabase } from './db.new.js'

const dir = 'C:/Users/Zahuis/AppData/Local/Temp/dbsmoke'
fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(dir, { recursive: true })

const raw = new Database(`${dir}/app.sqlite`)
raw.exec('CREATE TABLE users (id TEXT PRIMARY KEY)')
raw.prepare('INSERT INTO users (id) VALUES (?)').run('u1')
raw.prepare('INSERT INTO users (id) VALUES (?)').run('u2')

const db = initializeDatabase(raw)
const counts = db.loadCatalog(
  [
    { id: 's1', name: 'Alpha', category: 'Cat', description: 'd', sourceData: { mainHeroes: ['h1'], flexHeroes: [] } },
    { id: 's2', name: 'Beta', category: 'Cat', description: 'd', sourceData: { mainHeroes: [], flexHeroes: ['h1'] } },
  ],
  [{ id: 'h1', name: 'Hero One', tier: 'A', iconUrl: '' }],
)
assert.deepEqual(counts, { souvenirs: { created: 2, updated: 0 }, heroes: { created: 1, updated: 0 } })

const v1 = db.forUser('u1')
const v2 = db.forUser('u2')

// Shared catalog visible to both users
assert.equal(v1.list().length, 2)
assert.equal(v2.list().length, 2)
assert.equal(v1.get('s1').heroes.length, 1)

// Default profile created for each user, scoped by user
assert.equal(v1.listProfiles().length, 1)
assert.equal(v1.listProfiles()[0].id, 'default-u1')
assert.equal(v2.listProfiles()[0].id, 'default-u2')

// Per-user completion
v1.setCompletion('s1', true)
assert.equal(v1.get('s1').completed, true)
assert.equal(v2.get('s1').completed, false)
assert.equal(v2.list().find((i) => i.id === 's1').completed, false)
v1.setCompletion('s1', false)
assert.equal(v1.get('s1').completed, false)

// Per-user points, hero unlock, and upgrade
assert.equal(v1.getAccount().points, 1)
assert.equal(v1.setHeroUnlocked('h1', true).status, 'insufficient_points')
v1.addPoints(200)
assert.equal(v1.getAccount().points, 201)
const unlock = v1.setHeroUnlocked('h1', true)
assert.equal(unlock.status, 'saved')
assert.equal(v1.getAccount().points, 101)
assert.equal(v1.listHeroes()[0].unlocked, true)
assert.equal(v2.listHeroes()[0].unlocked, false)
assert.equal(v2.getAccount().points, 1)
assert.equal(v2.getAccount().level, 34)

const upgrade = v1.upgradeAccount()
assert.equal(upgrade.status, 'upgraded')
assert.equal(v1.getAccount().level, 35)
assert.equal(v2.getAccount().level, 34)

// Reverse the hero unlock for u1 only
const txs = v1.listPointTransactions()
const heroTx = txs.find((t) => t.actionType === 'hero_unlock')
assert.equal(v1.reversePointTransaction(heroTx.id).status, 'reversed')
assert.equal(v1.listHeroes()[0].unlocked, false)
assert.equal(v2.listHeroes()[0].unlocked, false)

// Per-user backup / restore
v1.setCompletion('s2', true)
const snapshot = v1.backup()
v1.setCompletion('s2', false)
assert.equal(v1.get('s2').completed, false)
v1.restore(snapshot)
assert.equal(v1.get('s2').completed, true)
assert.equal(v2.get('s2').completed, false)

// Shared catalog write visible to both
db.upsert([{ id: 's3', name: 'Gamma', category: 'Cat', description: '', sourceData: {} }])
assert.equal(v1.list().length, 3)
assert.equal(v2.list().length, 3)

console.log('SMOKE OK')
db.close()
