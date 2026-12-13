import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { createDatabase } from './db.js'
import { loadDataDirectory } from './data-loader.js'

const SESSION_MS = 30 * 24 * 60 * 60 * 1000

const hashToken = (token) => createHash('sha256').update(token).digest('hex')

// Registry of Google accounts and login sessions. Each user's collection lives in its own database.
export function createUserStore(filename) {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true })
  const db = new Database(filename)
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      google_sub TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      picture TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_login_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
  `)

  const toUser = (row) => (row ? { id: row.id, email: row.email, name: row.name, picture: row.picture } : null)
  const getUser = (id) => toUser(db.prepare('SELECT id, email, name, picture FROM users WHERE id = ?').get(id))

  return {
    upsertGoogleUser({ sub, email, name = '', picture = '' }) {
      const now = new Date().toISOString()
      const existing = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(sub)
      if (existing) {
        db.prepare('UPDATE users SET email = ?, name = ?, picture = ?, last_login_at = ? WHERE id = ?')
          .run(email, name, picture, now, existing.id)
        return getUser(existing.id)
      }
      const id = randomUUID()
      db.prepare(`
        INSERT INTO users (id, google_sub, email, name, picture, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, sub, email, name, picture, now, now)
      return getUser(id)
    },

    // The earliest account owns the legacy single-user database, if one was present.
    firstUserId() {
      return db.prepare('SELECT id FROM users ORDER BY rowid LIMIT 1').get()?.id ?? null
    },

    createSession(userId) {
      const now = Date.now()
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now)
      const token = randomBytes(32).toString('base64url')
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .run(hashToken(token), userId, now + SESSION_MS)
      return token
    },

    findSession(token) {
      const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(hashToken(token))
      if (!row) return null
      if (row.expires_at < Date.now()) {
        this.deleteSession(token)
        return null
      }
      return getUser(row.user_id)
    },

    deleteSession(token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
    },

    close() {
      db.close()
    },
  }
}

// Opens (and on first use provisions) the database that belongs to each user.
export function createUserDatabases({ directory, dataDirectory, legacyDatabasePath, store }) {
  const opened = new Map()

  function provision(userId, filename) {
    mkdirSync(path.dirname(filename), { recursive: true })
    const partial = `${filename}.partial`
    rmSync(partial, { force: true })
    if (legacyDatabasePath && existsSync(legacyDatabasePath) && store.firstUserId() === userId) {
      // The first account inherits the existing single-user collection; the legacy file is left untouched.
      const legacy = new Database(legacyDatabasePath, { readonly: true, fileMustExist: true })
      try {
        legacy.prepare('VACUUM INTO ?').run(partial)
      } finally {
        legacy.close()
      }
    } else {
      const db = createDatabase(partial)
      try {
        loadDataDirectory(dataDirectory, db)
      } finally {
        db.close()
      }
    }
    renameSync(partial, filename)
  }

  return {
    open(userId) {
      if (!opened.has(userId)) {
        const filename = path.join(directory, `${userId}.sqlite`)
        if (!existsSync(filename)) provision(userId, filename)
        opened.set(userId, createDatabase(filename))
      }
      return opened.get(userId)
    },

    close() {
      for (const db of opened.values()) db.close()
      opened.clear()
    },
  }
}
