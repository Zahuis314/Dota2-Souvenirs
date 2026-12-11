import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadDataDirectory } from '../server/data-loader.js'
import { createDatabase } from '../server/db.js'

function writeJson(directory, filename, data) {
  writeFileSync(path.join(directory, filename), JSON.stringify(data))
}

test('data loader upserts souvenirs, heroes, and hero links while preserving completion', (context) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'souvenir-ledger-'))
  const database = createDatabase(':memory:')
  context.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const hero = { id: 'arc_warden', name: 'Arc Warden', tier: 'starter' }
  const firstItem = {
    id: 'sample_one',
    name: 'Sample One',
    description: 'A sample description.',
    primaryCategory: 'Attack',
    summary: 'A short note.',
    cooldown: 1.2,
    mainHeroes: ['arc_warden'],
    flexHeroes: [],
    onlyHero: 'arc_warden',
    heroIconUrl: 'https://example.test/heroes/arc_warden.png',
    iconUrl: 'https://example.test/items/sample_one.png',
    tags: ['Attack'],
    augmentIds: ['sample_augment'],
  }
  const secondItem = {
    id: 'sample_two',
    name: 'Sample Two',
    description: '',
    primaryCategory: 'Mobility',
    mainHeroes: [],
    flexHeroes: ['arc_warden'],
    tags: [],
    augmentIds: [],
  }
  writeJson(directory, 'p1.json', { heroes: [hero], items: [firstItem] })
  writeJson(directory, 'p2.json', { items: [secondItem] })

  const initial = loadDataDirectory(directory, database)
  assert.deepEqual(initial, {
    files: 2,
    souvenirCount: 2,
    heroCount: 1,
    souvenirs: { created: 2, updated: 0 },
    heroes: { created: 1, updated: 0 },
  })
  assert.deepEqual(database.listHeroes(), [{
    ...hero,
    iconUrl: 'https://example.test/heroes/arc_warden.png',
    unlocked: false,
  }])
  assert.equal(database.get('sample_one').iconUrl, 'https://example.test/items/sample_one.png')
  assert.equal(database.get('sample_one').primaryCategory, 'Attack')
  assert.deepEqual(database.get('sample_one').heroes, [
    { id: 'arc_warden', name: 'Arc Warden', tier: 'starter', role: 'main', unlocked: false },
  ])
  assert.deepEqual(database.get('sample_two').heroes, [
    { id: 'arc_warden', name: 'Arc Warden', tier: 'starter', role: 'flex', unlocked: false },
  ])
  assert.equal(database.get('sample_one').summary, 'A short note.')
  assert.equal(database.get('sample_one').cooldown, 1.2)
  database.setCompletion('sample_one', true)

  firstItem.name = 'Updated Sample One'
  writeJson(directory, 'p1.json', { heroes: [hero], items: [firstItem] })
  const updated = loadDataDirectory(directory, database)
  assert.deepEqual(updated.souvenirs, { created: 0, updated: 2 })
  assert.deepEqual(updated.heroes, { created: 0, updated: 1 })
  assert.equal(database.get('sample_one').name, 'Updated Sample One')
  assert.equal(database.get('sample_one').completed, true)
})

test('data loader imports v2 souvenirs with detailed hero icons and preserves completion', (context) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'souvenir-ledger-v2-'))
  const database = createDatabase(':memory:')
  context.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  })

  writeJson(directory, 'souvenirs.json', {
    heroes: [{ id: 'arc_warden', name: 'Arc Warden', tier: 'cog_100' }],
    items: [{
      id: 'sample_v2',
      name: 'V2 Sample',
      description: 'Imported from the v2 dataset.',
      primaryCategory: 'Control',
      mainHeroes: ['arc_warden'],
      flexHeroes: [],
      poolType: 'hero_exclusive',
      iconUrl: 'https://example.test/items/sample_v2.png',
      tags: ['Control'],
    }],
  })
  writeJson(directory, 'heroes-detail.json', {
    heroes: [{
      id: 'arc_warden',
      name: 'Arc Warden',
      iconUrl: 'https://example.test/heroes/arc_warden.png',
    }],
  })

  const result = loadDataDirectory(directory, database)
  assert.deepEqual(result, {
    files: 2,
    souvenirCount: 1,
    heroCount: 1,
    souvenirs: { created: 1, updated: 0 },
    heroes: { created: 1, updated: 0 },
  })
  assert.equal(database.get('sample_v2').primaryCategory, 'Control')
  assert.equal(database.get('sample_v2').iconUrl, 'https://example.test/items/sample_v2.png')
  assert.deepEqual(database.get('sample_v2').heroes, [
    { id: 'arc_warden', name: 'Arc Warden', tier: 'cog_100', role: 'main', unlocked: false },
  ])
  assert.deepEqual(database.listHeroes(), [{
    id: 'arc_warden',
    name: 'Arc Warden',
    tier: 'cog_100',
    iconUrl: 'https://example.test/heroes/arc_warden.png',
    unlocked: false,
  }])

  database.setCompletion('sample_v2', true)
  loadDataDirectory(directory, database)
  assert.equal(database.get('sample_v2').completed, true)
})

test('data loader rejects invalid hero references before importing rows', (context) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'souvenir-ledger-'))
  const database = createDatabase(':memory:')
  context.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  })

  writeJson(directory, 'p1.json', {
    heroes: [{ id: 'known_hero', name: 'Known Hero', tier: '' }],
    items: [{
      id: 'bad_item',
      name: 'Broken Link',
      mainHeroes: ['missing_hero'],
    }],
  })
  assert.throws(() => loadDataDirectory(directory, database), /unknown hero "missing_hero"/)
  assert.equal(database.list().length, 0)
  assert.equal(database.listHeroes().length, 0)
})
