import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { loadDataDirectory } from './data-loader.js'
import { createDatabase } from './sqlite-node.js'

const INITIAL_ACCOUNT_LEVEL = 34
const INITIAL_POINTS = 1

// Copies the legacy per-account databases (data/users.sqlite + data/users/<id>.sqlite)
// into the shared database. Legacy data is read-only here; everything is written in one transaction.
export function migrateLegacyData({ database, dataDirectory, usersDirectory, legacyUsersPath, legacyDatabasePath }) {
  const target = database.raw
  if (!existsSync(legacyUsersPath)) throw new Error(`Legacy user registry not found: ${legacyUsersPath}`)
  const registry = openReadonly(legacyUsersPath)
  const report = { users: [], sessions: 0 }

  try {
    if (target.prepare('SELECT COUNT(*) AS count FROM souvenirs').pluck().get() === 0) {
      loadDataDirectory(dataDirectory, database)
    }
    const catalog = {
      souvenirIds: new Set(target.prepare('SELECT id FROM souvenirs').pluck().all()),
      heroIds: new Set(target.prepare('SELECT id FROM heroes').pluck().all()),
    }
    const legacyUsers = registry.prepare('SELECT * FROM users ORDER BY rowid').all()

    const userIdMap = new Map()
    target.transaction(() => {
      legacyUsers.forEach((user, index) => {
        // A Google account that already exists in the shared database keeps its id; the legacy data moves onto it.
        const existing = target.prepare('SELECT id FROM users WHERE google_sub = ?').get(user.google_sub)
        const userId = existing?.id ?? user.id
        userIdMap.set(user.id, userId)
        if (!existing) {
          target.prepare(`
            INSERT INTO users (id, google_sub, email, name, picture, created_at, last_login_at)
            VALUES (@id, @google_sub, @email, @name, @picture, @created_at, @last_login_at)
          `).run({
            id: user.id,
            google_sub: user.google_sub,
            email: user.email,
            name: user.name ?? '',
            picture: user.picture ?? '',
            created_at: user.created_at,
            last_login_at: user.last_login_at,
          })
        }

        const source = legacyDatabaseFor(user.id, index)
        if (!source) {
          report.users.push({ id: user.id, status: 'no legacy data' })
          return
        }
        if (hasProfiles(userId) && !removeEmptyPlaceholder(userId)) {
          report.users.push({ id: user.id, status: 'skipped: already has profiles' })
          return
        }
        const legacy = openReadonly(source.file)
        try {
          report.users.push({ id: user.id, userId, source: source.label, status: 'migrated', ...migrateUser(target, legacy, userId, catalog) })
        } finally {
          legacy.close()
        }
      })

      if (hasTable(registry, 'sessions')) {
        const copySession = target.prepare('INSERT OR IGNORE INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        for (const session of registry.prepare('SELECT token_hash, user_id, expires_at FROM sessions').all()) {
          const userId = userIdMap.get(session.user_id)
          if (!userId) continue
          report.sessions += copySession.run(session.token_hash, userId, session.expires_at).changes
        }
      }
    })()
  } finally {
    registry.close()
  }

  return report

  function hasProfiles(userId) {
    return Boolean(target.prepare('SELECT 1 FROM profiles WHERE user_id = ? LIMIT 1').get(userId))
  }

  // The app creates an empty 'default-<userId>' profile on first sign-in. It is replaced by the legacy data.
  // Returns false (and changes nothing) when the account has any real data of its own.
  function removeEmptyPlaceholder(userId) {
    const profiles = target.prepare('SELECT id FROM profiles WHERE user_id = ?').pluck().all(userId)
    if (profiles.length !== 1 || profiles[0] !== `default-${userId}`) return false
    const profileTables = ['account_point_transactions', 'souvenir_preferences', 'hero_preferences', 'ui_preferences', 'point_rule_profiles', 'collection_goals', 'game_sessions', 'account_snapshots', 'filter_presets', 'activity_history']
    for (const table of profileTables) {
      if (target.prepare(`SELECT 1 FROM ${table} WHERE profile_id = ? LIMIT 1`).get(profiles[0])) return false
    }
    if (target.prepare('SELECT 1 FROM user_souvenirs WHERE user_id = ? LIMIT 1').get(userId)) return false
    if (target.prepare('SELECT 1 FROM user_heroes WHERE user_id = ? LIMIT 1').get(userId)) return false
    target.prepare('DELETE FROM profile_accounts WHERE profile_id = ?').run(profiles[0])
    target.prepare('DELETE FROM user_state WHERE user_id = ?').run(userId)
    target.prepare('DELETE FROM profiles WHERE id = ?').run(profiles[0])
    return true
  }

  function legacyDatabaseFor(userId, index) {
    const perUser = path.join(usersDirectory, `${userId}.sqlite`)
    if (existsSync(perUser)) return { file: perUser, label: perUser }
    // The first account received a copy of the original souvenirs database when it was created.
    if (index === 0 && existsSync(legacyDatabasePath)) return { file: legacyDatabasePath, label: legacyDatabasePath }
    return null
  }
}

function migrateUser(target, legacy, userId, catalog) {
  const counts = {}
  const skipped = { souvenirs: 0, heroes: 0 }

  // Legacy profile ids are global in the new schema, so clashing ids are suffixed with the user id.
  const profileMap = new Map()
  for (const { id } of hasTable(legacy, 'profiles') ? legacy.prepare('SELECT id FROM profiles').all() : []) {
    const taken = id !== 'default' && target.prepare('SELECT 1 FROM profiles WHERE id = ?').get(id)
    profileMap.set(id, id === 'default' ? `default-${userId}` : taken ? `${id}-${userId}` : id)
  }
  const mapProfile = (legacyId) => profileMap.get(legacyId ?? 'default') ?? null
  // Rows that point at a profile or catalog item missing from the new database are dropped.
  const profileScoped = (row) => (mapProfile(row.profile_id) ? { ...row, profile_id: mapProfile(row.profile_id) } : null)
  // Ids of text-keyed tables are global too; a clashing id gets the user id appended.
  const freeId = (table, id) => (target.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) ? `${id}-${userId}` : id)

  counts.profiles = copyRows(legacy, target, 'profiles', {
    extra: { user_id: userId },
    map: (row) => ({ ...row, id: profileMap.get(row.id) }),
  }).count

  counts.profileAccounts = copyRows(legacy, target, 'profile_accounts', { map: profileScoped }).count
  for (const profileId of profileMap.values()) {
    if (target.prepare('SELECT 1 FROM profile_accounts WHERE profile_id = ?').get(profileId)) continue
    target.prepare('INSERT INTO profile_accounts (profile_id, level, points) VALUES (?, ?, ?)')
      .run(profileId, INITIAL_ACCOUNT_LEVEL, INITIAL_POINTS)
  }

  const legacyActive = hasTable(legacy, 'app_state')
    ? legacy.prepare('SELECT active_profile_id FROM app_state WHERE id = 1').get()?.active_profile_id
    : null
  const activeProfileId = mapProfile(legacyActive) ?? [...profileMap.values()][0] ?? null
  if (activeProfileId) {
    target.prepare(`
      INSERT INTO user_state (user_id, active_profile_id) VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET active_profile_id = excluded.active_profile_id
    `).run(userId, activeProfileId)
  }

  counts.completedSouvenirs = 0
  if (hasColumns(legacy, 'souvenirs', ['id', 'completed', 'collected_at'])) {
    const insertCompletion = target.prepare(`
      INSERT INTO user_souvenirs (user_id, souvenir_id, completed, collected_at) VALUES (?, ?, 1, ?)
    `)
    for (const row of legacy.prepare('SELECT id, completed, collected_at FROM souvenirs WHERE completed = 1').all()) {
      if (!catalog.souvenirIds.has(row.id)) {
        skipped.souvenirs += 1
        continue
      }
      insertCompletion.run(userId, row.id, row.collected_at ?? null)
      counts.completedSouvenirs += 1
    }
  }

  counts.unlockedHeroes = 0
  if (hasColumns(legacy, 'heroes', ['id', 'unlocked'])) {
    const insertUnlock = target.prepare('INSERT INTO user_heroes (user_id, hero_id, unlocked) VALUES (?, ?, 1)')
    for (const row of legacy.prepare('SELECT id FROM heroes WHERE unlocked = 1').all()) {
      if (!catalog.heroIds.has(row.id)) {
        skipped.heroes += 1
        continue
      }
      insertUnlock.run(userId, row.id)
      counts.unlockedHeroes += 1
    }
  }

  const souvenirScoped = (row) => (catalog.souvenirIds.has(row.souvenir_id) ? profileScoped(row) : null)
  const heroScoped = (row) => (catalog.heroIds.has(row.hero_id) ? profileScoped(row) : null)

  copyRows(legacy, target, 'souvenir_preferences', { map: souvenirScoped })
  copyRows(legacy, target, 'hero_preferences', { map: heroScoped })
  copyRows(legacy, target, 'ui_preferences', { map: profileScoped })

  for (const table of ['point_rule_profiles', 'collection_goals', 'game_sessions', 'account_snapshots', 'filter_presets']) {
    copyRows(legacy, target, table, {
      map: (row) => {
        const scoped = profileScoped(row)
        return scoped && { ...scoped, id: freeId(table, row.id) }
      },
    })
  }

  // Transactions are autoincrement rows; reversal links must follow the new ids.
  const transactionIds = new Map()
  counts.pointTransactions = copyRows(legacy, target, 'account_point_transactions', {
    omitColumns: ['id'],
    idMap: transactionIds,
    map: (row) => {
      const scoped = profileScoped(row)
      if (!scoped) return null
      return { ...scoped, reversal_of_id: row.reversal_of_id == null ? null : transactionIds.get(row.reversal_of_id) ?? null }
    },
  }).count

  copyRows(legacy, target, 'activity_history', {
    omitColumns: ['id'],
    map: (row) => ({ ...row, profile_id: mapProfile(row.profile_id) }),
  })

  return { ...counts, skipped }
}

// Copies every row of `table` that exists in both databases. `map` receives the legacy row
// (with `extra` merged in) and returns the row to insert, or null to skip it.
function copyRows(legacy, target, table, { extra = {}, map = (row) => row, omitColumns = [], idMap } = {}) {
  if (!hasTable(legacy, table)) return { count: 0 }
  const targetColumns = columnsOf(target, table)
  const legacyColumns = new Set([...columnsOf(legacy, table), ...Object.keys(extra)])
  const columns = targetColumns.filter((column) => legacyColumns.has(column) && !omitColumns.includes(column))
  const insert = target.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((column) => `@${column}`).join(', ')})`)
  let count = 0
  for (const row of legacy.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()) {
    const mapped = map({ ...row, ...extra })
    if (!mapped) continue
    const result = insert.run(Object.fromEntries(columns.map((column) => [column, mapped[column] ?? null])))
    if (idMap && row.id !== undefined) idMap.set(row.id, result.lastInsertRowid)
    count += 1
  }
  return { count }
}

function openReadonly(file) {
  return new Database(file, { readonly: true, fileMustExist: true })
}

function hasTable(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
}

function columnsOf(db, table) {
  return db.prepare(`PRAGMA table_info("${table}")`).all().map((column) => column.name)
}

function hasColumns(db, table, columns) {
  if (!hasTable(db, table)) return false
  const existing = new Set(columnsOf(db, table))
  return columns.every((column) => existing.has(column))
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  const projectDirectory = path.resolve(path.dirname(currentFile), '..')
  const dataRoot = path.join(projectDirectory, 'data')
  const database = createDatabase(process.env.APP_DATABASE_PATH || path.join(dataRoot, 'app.sqlite'))
  try {
    const report = migrateLegacyData({
      database,
      dataDirectory: path.join(dataRoot, 'v2'),
      usersDirectory: path.join(dataRoot, 'users'),
      legacyUsersPath: process.env.USERS_DATABASE_PATH || path.join(dataRoot, 'users.sqlite'),
      legacyDatabasePath: process.env.DATABASE_PATH || path.join(dataRoot, 'souvenirs.sqlite'),
    })
    console.log(JSON.stringify(report, null, 2))
  } finally {
    database.close()
  }
}
