import { mkdirSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { initializeDatabase } from './db.js'

export function createDatabase(filename) {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true })
  return initializeDatabase(new Database(filename))
}
