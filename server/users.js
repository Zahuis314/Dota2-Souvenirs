import { createHash, randomBytes, randomUUID } from 'node:crypto'

const SESSION_MS = 30 * 24 * 60 * 60 * 1000

const hashToken = (token) => createHash('sha256').update(token).digest('hex')

// Google accounts and login sessions, stored in the shared database opened by db.js.
export function createUserStore(db) {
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
  }
}
