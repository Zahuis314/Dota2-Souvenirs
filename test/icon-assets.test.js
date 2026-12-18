import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createTestUser } from './session.js'
import { createDatabase } from '../server/sqlite-node.js'
import { syncIconAssets } from '../server/icon-assets.js'

test('icon sync downloads manifest assets, updates local URLs, and reloads SQLite', async (context) => {
  const projectDirectory = mkdtempSync(path.join(tmpdir(), 'souvenir-icons-'))
  const dataDirectory = path.join(projectDirectory, 'data', 'v2')
  mkdirSync(dataDirectory, { recursive: true })
  mkdirSync(path.join(projectDirectory, 'public'), { recursive: true })
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l/8AAAAASUVORK5CYII=',
    'base64',
  )
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    response.writeHead(200, { 'Content-Type': 'image/png' })
    response.end(png)
  }).listen(0)
  context.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    rmSync(projectDirectory, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}/`

  writeFileSync(path.join(dataDirectory, 'icon_manifest.json'), JSON.stringify({
    heroes: { npc_dota_hero_sample: 'icons/heroes/npc_dota_hero_sample.png' },
    souvenirs: {
      item_sample: 'icons/souvenirs/item_sample.png',
      item_extra: 'icons/souvenirs/item_extra.png',
    },
  }))
  writeFileSync(path.join(dataDirectory, 'souvenirs.json'), JSON.stringify({
    heroes: [{ id: 'sample', name: 'Sample Hero', tier: 'starter' }],
    items: [{
      id: 'item_sample',
      name: 'Sample Souvenir',
      primaryCategory: 'Control',
      mainHeroes: ['sample'],
      flexHeroes: [],
      onlyHero: null,
      iconUrl: 'https://old.example/item.png',
      heroIconUrl: 'https://old.example/hero.png',
    }],
  }))
  writeFileSync(path.join(dataDirectory, 'heroes-detail.json'), JSON.stringify({
    heroes: [{
      id: 'sample',
      name: 'Sample Hero',
      iconUrl: 'https://old.example/hero.png',
    }],
  }))

  const result = await syncIconAssets(projectDirectory, baseUrl)
  assert.equal(result.downloaded, 3)
  assert.equal(requests.length, 3)
  assert.ok(requests.includes('/icons/souvenirs/item_extra.png'))
  const updatedSouvenirs = JSON.parse(readFileSync(path.join(dataDirectory, 'souvenirs.json'), 'utf8'))
  const updatedHeroes = JSON.parse(readFileSync(path.join(dataDirectory, 'heroes-detail.json'), 'utf8'))
  assert.equal(updatedSouvenirs.items[0].iconUrl, '/icons/souvenirs/item_sample.png')
  assert.equal(updatedSouvenirs.items[0].heroIconUrl, '/icons/heroes/npc_dota_hero_sample.png')
  assert.equal(updatedHeroes.heroes[0].iconUrl, '/icons/heroes/npc_dota_hero_sample.png')
  assert.deepEqual(
    readFileSync(path.join(projectDirectory, 'public', 'icons', 'souvenirs', 'item_sample.png')),
    png,
  )

  const database = createDatabase(path.join(projectDirectory, 'data', 'app.sqlite'))
  try {
    const { db } = createTestUser(database)
    assert.equal(db.get('item_sample').iconUrl, '/icons/souvenirs/item_sample.png')
    assert.equal(db.listHeroes()[0].iconUrl, '/icons/heroes/npc_dota_hero_sample.png')
  } finally {
    database.close()
  }
})
