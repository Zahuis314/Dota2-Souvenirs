import assert from 'node:assert/strict'
import test from 'node:test'
import { parseImport, serializeCsv } from '../server/catalog.js'

test('CSV import handles escaped quotes, commas, and newlines', () => {
  const source = 'name,category,description,completed\r\n"Old ""Gold"", Keepsake",Archive,"First line,\r\nsecond line",true'
  const result = parseImport(source, 'csv')

  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.items, [{
    id: 'old-gold-keepsake',
    name: 'Old "Gold", Keepsake',
    category: 'Archive',
    description: 'First line,\r\nsecond line',
    completed: true,
    sourceData: {},
  }])
})

test('JSON import reports invalid and repeated entries without discarding valid rows', () => {
  const result = parseImport(JSON.stringify([
    { name: 'Copper Compass' },
    { id: 'copper-compass', name: 'Duplicate' },
    { name: '' },
  ]), 'json')

  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].id, 'copper-compass')
  assert.deepEqual(result.errors.map((issue) => issue.row), [2, 3])
})

test('CSV export quotes fields so they can be imported again', () => {
  const item = {
    id: 'silver-key',
    name: 'Silver, "Key"',
    category: 'Archive',
    description: 'One line\nAnother line',
    completed: true,
  }

  const result = parseImport(serializeCsv([item]), 'csv')
  assert.deepEqual(result.items, [{ ...item, sourceData: {} }])
  assert.deepEqual(result.errors, [])
})

test('malformed CSV and non-array JSON fail explicitly', () => {
  assert.throws(() => parseImport('{"name":"not csv"}', 'csv'), /name column/)
  assert.throws(() => parseImport('{"name":"not an array"}', 'json'), /array/)
  assert.throws(() => parseImport('name\n"unclosed', 'csv'), /not closed/)
})
