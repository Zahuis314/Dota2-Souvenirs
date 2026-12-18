const MAX_ROWS = 10000

function isoNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function normalizeHeroPreference(value, heroId) {
  assertObject(value, 'hero preference')
  return {
    heroId,
    group: text(value.group ?? '', 'group', 120),
    notes: text(value.notes ?? '', 'notes', 4000),
  }
}

function normalizeRuleProfile(value) {
  assertObject(value, 'rule profile')
  return {
    id: identifier(value.id, 'rule profile id'),
    name: text(value.name, 'rule profile name', 200, true),
    pointsPerWin: integer(value.pointsPerWin, 'pointsPerWin', 0, 1000000),
    pointsPerLoss: integer(value.pointsPerLoss, 'pointsPerLoss', 0, 1000000),
    averageMatchMinutes: typeof value.averageMatchMinutes === 'number'
      && Number.isFinite(value.averageMatchMinutes)
      && value.averageMatchMinutes > 0
      && value.averageMatchMinutes <= 300
      ? value.averageMatchMinutes
      : (() => { throw new Error('averageMatchMinutes must be greater than 0 and at most 300.') })(),
  }
}

function assertObject(value, label) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`)
  }
}

function text(value, label, max = 200, required = false) {
  if (typeof value !== 'string') {
    if (!required && (value === undefined || value === null)) return ''
    throw new Error(`${label} must be text.`)
  }
  const result = value.trim()
  if (required && !result) throw new Error(`${label} is required.`)
  if (result.length > max) throw new Error(`${label} must be ${max} characters or fewer.`)
  return result
}

function identifier(value, label) {
  const result = text(value, label, 120, true)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(result)) {
    throw new Error(`${label} contains invalid characters.`)
  }
  return result
}

function integer(value, label, minimum, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be an integer between ${minimum} and ${maximum}.`)
  }
  return value
}

function nullableDate(value, label) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${label} must be an ISO date or null.`)
  }
  return value
}

function jsonText(value, label) {
  assertObject(value, label)
  return JSON.stringify(value)
}

function parseJson(value, label) {
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${label} is invalid JSON.`)
  }
}

function parseBool(value, label) {
  if (typeof value !== 'boolean') throw new Error(`${label} must be a boolean.`)
  return value
}

function normalizeProfile(value) {
  assertObject(value, 'profile')
  return {
    id: identifier(value.id, 'profile id'),
    name: text(value.name, 'profile name', 200, true),
  }
}

function normalizePreference(value, souvenirId) {
  assertObject(value, 'preference')
  return {
    souvenirId,
    wishlist: parseBool(value.wishlist ?? false, 'wishlist'),
    priority: integer(value.priority ?? 0, 'priority', 0, 5),
    notes: text(value.notes ?? '', 'notes', 4000),
    group: text(value.group ?? '', 'group', 120),
  }
}

function normalizeGoal(value) {
  assertObject(value, 'goal')
  return {
    id: identifier(value.id, 'goal id'),
    name: text(value.name, 'goal name', 200, true),
    targetCount: integer(value.targetCount, 'targetCount', 0, 1000000),
    category: text(value.category ?? '', 'category', 120),
    deadline: nullableDate(value.deadline, 'deadline'),
    active: parseBool(value.active ?? true, 'active'),
  }
}

function durationMinutes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1440) {
    throw new Error('durationMinutes must be between 0 and 1440 minutes.')
  }
  return Math.round(value * 60) / 60
}

function normalizeSession(value) {
  assertObject(value, 'session')
  return {
    id: identifier(value.id, 'session id'),
    startedAt: nullableDate(value.startedAt, 'startedAt') ?? isoNow(),
    durationMinutes: durationMinutes(value.durationMinutes),
    pointsEarned: integer(value.pointsEarned, 'pointsEarned', 0, 1000000),
    difficulty: integer(value.difficulty ?? 1, 'difficulty', 1),
    heroId: text(value.heroId ?? '', 'heroId', 120),
    result: text(value.result ?? '', 'result', 80),
    notes: text(value.notes ?? '', 'notes', 4000),
    souvenirIds: souvenirIdList(value.souvenirIds),
  }
}

function souvenirIdList(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('souvenirIds must be a list.')
  if (value.length > 500) throw new Error('Too many souvenirs for one session.')
  return [...new Set(value.map((id) => identifier(id, 'souvenir id')))]
}

function normalizeSnapshot(value) {
  assertObject(value, 'snapshot')
  return {
    id: identifier(value.id, 'snapshot id'),
    capturedAt: nullableDate(value.capturedAt, 'capturedAt') ?? isoNow(),
    level: integer(value.level, 'level', 0, 80),
    points: integer(value.points, 'points', 0),
    nextUpgradeCost: value.nextUpgradeCost === null ? null : integer(value.nextUpgradeCost, 'nextUpgradeCost', 0),
    metadata: jsonText(value.metadata ?? {}, 'metadata'),
  }
}

function normalizePreset(value) {
  assertObject(value, 'preset')
  return {
    id: identifier(value.id, 'preset id'),
    name: text(value.name, 'preset name', 200, true),
    filters: jsonText(value.filters ?? {}, 'filters'),
  }
}

function normalizeBackup(value) {
  assertObject(value, 'backup')
  if (value.version !== 1) throw new Error('Unsupported backup version.')
  const sections = ['profiles', 'souvenirs', 'heroes', 'souvenirHeroes', 'pointTransactions',
    'souvenirPreferences', 'heroPreferences', 'profileAccounts', 'collectionGoals', 'gameSessions', 'accountSnapshots', 'filterPresets',
    'pointRuleProfiles', 'uiPreferences', 'activityHistory']
  for (const section of sections) {
    if (!Array.isArray(value[section])) throw new Error(`backup.${section} must be an array.`)
  }
  if (typeof value.activeProfileId !== 'string' && value.activeProfileId !== null) {
    throw new Error('backup.activeProfileId must be text or null.')
  }
  const profileIds = new Set(value.profiles.map((profile) => normalizeProfile(profile).id))
  if (value.activeProfileId !== null && !profileIds.has(value.activeProfileId)) {
    throw new Error('backup.activeProfileId must reference a backup profile.')
  }
  for (const item of value.souvenirs) {
    assertObject(item, 'backup souvenir')
    identifier(item.id, 'backup souvenir id')
    text(item.name, 'backup souvenir name', 200, true)
    if (item.sourceData !== undefined) assertObject(item.sourceData, 'backup souvenir sourceData')
  }
  for (const hero of value.heroes) {
    assertObject(hero, 'backup hero')
    identifier(hero.id, 'backup hero id')
    text(hero.name, 'backup hero name', 200, true)
  }
  for (const link of value.souvenirHeroes) {
    assertObject(link, 'backup souvenir hero link')
    identifier(link.souvenirId, 'backup souvenirId')
    identifier(link.heroId, 'backup heroId')
    if (!['main', 'flex'].includes(link.role)) throw new Error('backup souvenir hero role is invalid.')
  }
  for (const transaction of value.pointTransactions) {
    assertObject(transaction, 'backup point transaction')
    integer(transaction.id, 'backup transaction id', 1)
    identifier(transaction.profileId, 'backup transaction profileId')
    assertObject(transaction.effectBefore, 'backup transaction effectBefore')
    assertObject(transaction.effectAfter, 'backup transaction effectAfter')
  }
  for (const account of value.profileAccounts) {
    assertObject(account, 'backup profile account')
    identifier(account.profileId, 'backup profile account profileId')
    integer(account.level, 'backup profile account level', 0, 80)
    integer(account.points, 'backup profile account points', 0)
  }
  if (value.account !== undefined) {
    assertObject(value.account, 'backup account')
    integer(value.account.level, 'backup account level', 0, 80)
    integer(value.account.points, 'backup account points', 0)
    if (value.account.nextUpgradeCost !== null) {
      integer(value.account.nextUpgradeCost, 'backup account nextUpgradeCost', 0)
    }
    if (typeof value.account.averageMatchMinutes !== 'number'
      || !Number.isFinite(value.account.averageMatchMinutes)
      || value.account.averageMatchMinutes <= 0
      || value.account.averageMatchMinutes > 300) {
      throw new Error('backup account averageMatchMinutes is invalid.')
    }
  }
  return value
}

export function initializeFeatureSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS profiles_by_user ON profiles(user_id, name);
    CREATE TABLE IF NOT EXISTS user_state (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      active_profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS profile_accounts (
      profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 80),
      points INTEGER NOT NULL CHECK (points >= 0),
      next_upgrade_cost INTEGER,
      points_per_win INTEGER NOT NULL DEFAULT 0 CHECK (points_per_win >= 0),
      points_per_loss INTEGER NOT NULL DEFAULT 0 CHECK (points_per_loss >= 0),
      average_match_minutes REAL NOT NULL DEFAULT 40 CHECK (average_match_minutes > 0)
    );
    CREATE TABLE IF NOT EXISTS account_point_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      action_type TEXT NOT NULL,
      points_delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      description TEXT NOT NULL,
      effect_type TEXT NOT NULL,
      effect_id TEXT NOT NULL DEFAULT '',
      effect_before TEXT NOT NULL,
      effect_after TEXT NOT NULL,
      reversed INTEGER NOT NULL DEFAULT 0 CHECK (reversed IN (0, 1)),
      reversible INTEGER NOT NULL DEFAULT 1 CHECK (reversible IN (0, 1)),
      reversal_of_id INTEGER REFERENCES account_point_transactions(id)
    );
    CREATE INDEX IF NOT EXISTS account_point_transactions_profile
      ON account_point_transactions(profile_id, created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS souvenir_preferences (
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      souvenir_id TEXT NOT NULL REFERENCES souvenirs(id) ON DELETE CASCADE,
      wishlist INTEGER NOT NULL DEFAULT 0 CHECK (wishlist IN (0, 1)),
      priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 5),
      notes TEXT NOT NULL DEFAULT '',
      group_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      PRIMARY KEY (profile_id, souvenir_id)
    );
    CREATE TABLE IF NOT EXISTS hero_preferences (
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      hero_id TEXT NOT NULL REFERENCES heroes(id) ON DELETE CASCADE,
      group_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      PRIMARY KEY (profile_id, hero_id)
    );
    CREATE TABLE IF NOT EXISTS point_rule_profiles (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      points_per_win INTEGER NOT NULL CHECK (points_per_win >= 0),
      points_per_loss INTEGER NOT NULL CHECK (points_per_loss >= 0),
      average_match_minutes REAL NOT NULL CHECK (average_match_minutes > 0),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS point_rule_profiles_profile ON point_rule_profiles(profile_id, name);
    CREATE TABLE IF NOT EXISTS collection_goals (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      target_count INTEGER NOT NULL CHECK (target_count >= 0),
      category TEXT NOT NULL DEFAULT '',
      deadline TEXT,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes >= 0),
      points_earned INTEGER NOT NULL CHECK (points_earned >= 0),
      difficulty INTEGER NOT NULL DEFAULT 1 CHECK (difficulty >= 1),
      hero_id TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS game_sessions_profile ON game_sessions(profile_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS game_session_souvenirs (
      session_id TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
      souvenir_id TEXT NOT NULL REFERENCES souvenirs(id) ON DELETE CASCADE,
      PRIMARY KEY (session_id, souvenir_id)
    );
    CREATE TABLE IF NOT EXISTS account_snapshots (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      captured_at TEXT NOT NULL,
      level INTEGER NOT NULL CHECK (level >= 0),
      points INTEGER NOT NULL CHECK (points >= 0),
      next_upgrade_cost INTEGER,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS filter_presets (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      filters TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS ui_preferences (
      profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      preferences TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS activity_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS activity_history_profile ON activity_history(profile_id, id DESC);
  `)
  // Databases created before match difficulty existed need the column added in place.
  if (!db.prepare('PRAGMA table_info(game_sessions)').all().some((column) => column.name === 'difficulty')) {
    db.exec('ALTER TABLE game_sessions ADD COLUMN difficulty INTEGER NOT NULL DEFAULT 1 CHECK (difficulty >= 1)')
  }
}

export function createFeatureDatabase(db, userId) {
  const OWNED = 'profile_id IN (SELECT id FROM profiles WHERE user_id = ?)'
  const profileStatement = db.prepare('SELECT id, name FROM profiles WHERE id = ? AND user_id = ?')
  const profileById = { get: (id) => profileStatement.get(id, userId) }
  const activeStatement = db.prepare('SELECT active_profile_id AS activeProfileId FROM user_state WHERE user_id = ?')
  const activeProfile = { get: () => activeStatement.get(userId) }
  const setActiveStatement = db.prepare(`
    INSERT INTO user_state (user_id, active_profile_id) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET active_profile_id = excluded.active_profile_id
  `)
  const setActiveId = (profileId) => setActiveStatement.run(userId, profileId)
  const insertHistory = db.prepare(`
    INSERT INTO activity_history (profile_id, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `)

  function resolveProfile(profileId) {
    const id = profileId ?? activeProfile.get()?.activeProfileId
    if (!id || !profileById.get(id)) throw new Error('A valid profile is required.')
    return id
  }

  function audit(profileId, action, entityType, entityId = '', details = {}) {
    insertHistory.run(profileId, text(action, 'action', 80, true), text(entityType, 'entityType', 80, true),
      text(entityId, 'entityId', 120), jsonText(details, 'details'))
  }

  function readProfile(row) {
    return row ? { id: row.id, name: row.name, active: row.id === activeProfile.get()?.activeProfileId } : null
  }

  function listProfiles() {
    return db.prepare('SELECT id, name FROM profiles WHERE user_id = ? ORDER BY name COLLATE NOCASE, id')
      .all(userId).map(readProfile)
  }

  function createProfile(value) {
    const profile = normalizeProfile(value)
    return db.transaction(() => {
      const inserted = db.prepare('INSERT OR IGNORE INTO profiles (id, user_id, name) VALUES (?, ?, ?)')
        .run(profile.id, userId, profile.name)
      if (inserted.changes === 0) throw new Error('Profile already exists.')
      db.prepare(`
        INSERT INTO profile_accounts (
          profile_id, level, points, next_upgrade_cost, points_per_win, points_per_loss, average_match_minutes
        )
        SELECT ?, level, points, next_upgrade_cost, points_per_win, points_per_loss, average_match_minutes
        FROM profile_accounts
        WHERE profile_id = (SELECT active_profile_id FROM user_state WHERE user_id = ?)
      `).run(profile.id, userId)
      db.prepare(`
        INSERT OR IGNORE INTO profile_accounts (profile_id, level, points, next_upgrade_cost, average_match_minutes)
        VALUES (?, 34, 1, 88, 40)
      `).run(profile.id)
      if (!activeProfile.get()?.activeProfileId) setActiveId(profile.id)
      audit(profile.id, 'created', 'profile', profile.id, { name: profile.name })
      return readProfile(profileById.get(profile.id))
    })()
  }

  function updateProfile(id, value) {
    const profileId = identifier(id, 'profile id')
    const profile = normalizeProfile({ ...value, id: profileId })
    return db.transaction(() => {
      if (!profileById.get(profileId)) throw new Error('Profile not found.')
      db.prepare('UPDATE profiles SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(profile.name, isoNow(), profileId, userId)
      audit(profileId, 'updated', 'profile', profileId, { name: profile.name })
      return readProfile(profileById.get(profileId))
    })()
  }

  function deleteProfile(id) {
    const profileId = identifier(id, 'profile id')
    return db.transaction(() => {
      if (!profileById.get(profileId)) throw new Error('Profile not found.')
      const active = activeProfile.get()?.activeProfileId === profileId
      db.prepare('DELETE FROM profiles WHERE id = ? AND user_id = ?').run(profileId, userId)
      if (active) {
        const replacement = db.prepare('SELECT id FROM profiles WHERE user_id = ? ORDER BY name COLLATE NOCASE, id LIMIT 1')
          .get(userId)
        setActiveId(replacement?.id ?? null)
      }
      return { deleted: profileId }
    })()
  }

  function setActiveProfile(id) {
    const profileId = identifier(id, 'profile id')
    if (!profileById.get(profileId)) throw new Error('Profile not found.')
    setActiveId(profileId)
    audit(profileId, 'activated', 'profile', profileId)
    return readProfile(profileById.get(profileId))
  }

  function listPreferences(profileId) {
    const id = resolveProfile(profileId)
    return db.prepare(`
      SELECT souvenir_id AS souvenirId, wishlist, priority, notes, group_name AS groupName
      FROM souvenir_preferences WHERE profile_id = ? ORDER BY souvenir_id
    `).all(id).map(({ groupName, ...row }) => ({ ...row, wishlist: Boolean(row.wishlist), group: groupName }))
  }

  function setPreference(souvenirId, value, profileId) {
    const id = resolveProfile(profileId)
    const itemId = identifier(souvenirId, 'souvenir id')
    if (!db.prepare('SELECT 1 FROM souvenirs WHERE id = ?').get(itemId)) throw new Error('Souvenir not found.')
    const preference = normalizePreference(value, itemId)
    db.prepare(`
      INSERT INTO souvenir_preferences (profile_id, souvenir_id, wishlist, priority, notes, group_name)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(profile_id, souvenir_id) DO UPDATE SET
        wishlist = excluded.wishlist, priority = excluded.priority, notes = excluded.notes,
        group_name = excluded.group_name,
        updated_at = ?
    `).run(id, itemId, Number(preference.wishlist), preference.priority, preference.notes,
      preference.group, isoNow())
    audit(id, 'updated', 'souvenir_preference', itemId, preference)
    return { ...preference, profileId: id }
  }

  function listHeroPreferences(profileId) {
    const id = resolveProfile(profileId)
    return db.prepare(`
      SELECT hero_id AS heroId, group_name AS groupName, notes
      FROM hero_preferences WHERE profile_id = ? ORDER BY hero_id
    `).all(id).map(({ groupName, ...row }) => ({ ...row, group: groupName }))
  }

  function setHeroPreference(heroId, value, profileId) {
    const id = resolveProfile(profileId)
    const itemId = identifier(heroId, 'hero id')
    if (!db.prepare('SELECT 1 FROM heroes WHERE id = ?').get(itemId)) throw new Error('Hero not found.')
    const preference = normalizeHeroPreference(value, itemId)
    db.prepare(`
      INSERT INTO hero_preferences (profile_id, hero_id, group_name, notes)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(profile_id, hero_id) DO UPDATE SET
        group_name = excluded.group_name, notes = excluded.notes, updated_at = ?
    `).run(id, itemId, preference.group, preference.notes, isoNow())
    audit(id, 'updated', 'hero_preference', itemId, preference)
    return { ...preference, profileId: id }
  }

  function listGoals(profileId) {
    const id = resolveProfile(profileId)
    return db.prepare(`
      SELECT id, name, target_count AS targetCount, category, deadline, active
      FROM collection_goals WHERE profile_id = ? ORDER BY created_at DESC, id
    `).all(id).map((row) => ({ ...row, active: Boolean(row.active) }))
  }

  function saveGoal(value, profileId) {
    const id = resolveProfile(profileId)
    const goal = normalizeGoal(value)
    db.prepare(`
      INSERT INTO collection_goals (id, profile_id, name, target_count, category, deadline, active)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(goal.id, id, goal.name, goal.targetCount, goal.category, goal.deadline, Number(goal.active))
    audit(id, 'created', 'collection_goal', goal.id, goal)
    return { ...goal, profileId: id }
  }

  function updateGoal(goalId, value, profileId) {
    const id = resolveProfile(profileId)
    const normalized = normalizeGoal({ ...value, id: goalId })
    const result = db.prepare(`
      UPDATE collection_goals SET name = ?, target_count = ?, category = ?, deadline = ?, active = ?, updated_at = ?
      WHERE id = ? AND profile_id = ?
    `).run(normalized.name, normalized.targetCount, normalized.category, normalized.deadline,
      Number(normalized.active), isoNow(), normalized.id, id)
    if (!result.changes) throw new Error('Collection goal not found.')
    audit(id, 'updated', 'collection_goal', normalized.id, normalized)
    return { ...normalized, profileId: id }
  }

  function deleteGoal(goalId, profileId) {
    const id = resolveProfile(profileId)
    const result = db.prepare('DELETE FROM collection_goals WHERE id = ? AND profile_id = ?').run(goalId, id)
    if (!result.changes) throw new Error('Collection goal not found.')
    audit(id, 'deleted', 'collection_goal', goalId)
    return { deleted: goalId }
  }

  function listSessions(profileId) {
    const id = resolveProfile(profileId)
    const sessions = db.prepare(`
      SELECT s.id, s.started_at AS startedAt, s.duration_minutes AS durationMinutes,
        s.points_earned AS pointsEarned, s.difficulty, s.hero_id AS heroId, h.name AS heroName, s.result, s.notes
      FROM game_sessions s LEFT JOIN heroes h ON h.id = s.hero_id
      WHERE s.profile_id = ? ORDER BY s.started_at DESC, s.id DESC
    `).all(id)
    const souvenirs = db.prepare(`
      SELECT l.session_id AS sessionId, l.souvenir_id AS souvenirId, v.name AS souvenirName
      FROM game_session_souvenirs l JOIN game_sessions s ON s.id = l.session_id
        LEFT JOIN souvenirs v ON v.id = l.souvenir_id
      WHERE s.profile_id = ? ORDER BY v.name, l.souvenir_id
    `).all(id)
    const bySession = new Map()
    for (const row of souvenirs) {
      const list = bySession.get(row.sessionId) ?? []
      list.push({ id: row.souvenirId, name: row.souvenirName ?? row.souvenirId })
      bySession.set(row.sessionId, list)
    }
    return sessions.map((session) => ({ ...session, souvenirs: bySession.get(session.id) ?? [] }))
  }

  // Souvenirs attached to a session are collected by the user; existing collection dates are kept.
  function markSessionSouvenirsCompleted(souvenirIds) {
    const markCompleted = db.prepare(`
      INSERT INTO user_souvenirs (user_id, souvenir_id, completed, collected_at, updated_at)
      VALUES (?, ?, 1, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, souvenir_id) DO UPDATE SET
        completed = 1,
        collected_at = COALESCE(user_souvenirs.collected_at, excluded.collected_at),
        updated_at = CURRENT_TIMESTAMP
    `)
    for (const souvenirId of souvenirIds) markCompleted.run(userId, souvenirId, isoNow())
  }

  // A won session at difficulty 5 or more completes its hero for this user.
  function markSessionHeroCompleted(session) {
    if (!session.heroId || session.result !== 'win' || session.difficulty < 5) return
    db.prepare(`
      INSERT INTO user_heroes (user_id, hero_id, completed) VALUES (?, ?, 1)
      ON CONFLICT(user_id, hero_id) DO UPDATE SET completed = 1
    `).run(userId, session.heroId)
  }

  function saveSession(value, profileId) {
    const id = resolveProfile(profileId)
    const session = normalizeSession(value)
    if (session.heroId && !db.prepare('SELECT 1 FROM heroes WHERE id = ?').get(session.heroId)) {
      throw new Error('Hero not found.')
    }
    for (const souvenirId of session.souvenirIds) {
      if (!db.prepare('SELECT 1 FROM souvenirs WHERE id = ?').get(souvenirId)) throw new Error('Souvenir not found.')
    }
    db.transaction(() => {
      db.prepare(`
        INSERT INTO game_sessions (id, profile_id, started_at, duration_minutes, points_earned, difficulty, hero_id, result, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(session.id, id, session.startedAt, session.durationMinutes, session.pointsEarned, session.difficulty,
        session.heroId, session.result, session.notes)
      const linkSouvenir = db.prepare('INSERT INTO game_session_souvenirs (session_id, souvenir_id) VALUES (?, ?)')
      for (const souvenirId of session.souvenirIds) linkSouvenir.run(session.id, souvenirId)
      markSessionSouvenirsCompleted(session.souvenirIds)
      markSessionHeroCompleted(session)
      if (session.pointsEarned > 0) {
        const account = db.prepare(`
          SELECT level, points, next_upgrade_cost AS nextUpgradeCost
          FROM profile_accounts WHERE profile_id = ?
        `).get(id)
        const points = account.points + session.pointsEarned
        db.prepare('UPDATE profile_accounts SET points = ? WHERE profile_id = ?').run(points, id)
        db.prepare(`
          INSERT INTO account_point_transactions (
            profile_id, action_type, points_delta, balance_after, description, effect_type,
            effect_before, effect_after, reversible
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          id,
          'points_added',
          session.pointsEarned,
          points,
          `Game session: ${session.result || 'completed'}`,
          'points',
          JSON.stringify({ points: account.points }),
          JSON.stringify({ points }),
        )
      }
      audit(id, 'created', 'game_session', session.id, session)
    })()
    return { ...session, profileId: id }
  }

  function deleteSession(sessionId, profileId) {
    const id = resolveProfile(profileId)
    return db.transaction(() => {
      const session = db.prepare(`
        SELECT points_earned AS pointsEarned, result
        FROM game_sessions WHERE id = ? AND profile_id = ?
      `).get(sessionId, id)
      if (!session) throw new Error('Game session not found.')
      const account = db.prepare('SELECT points FROM profile_accounts WHERE profile_id = ?').get(id)
      if (account.points < session.pointsEarned) {
        throw new Error('Cannot remove this session because its points have already been spent.')
      }
      const points = account.points - session.pointsEarned
      db.prepare('UPDATE profile_accounts SET points = ? WHERE profile_id = ?').run(points, id)
      db.prepare('DELETE FROM game_sessions WHERE id = ? AND profile_id = ?').run(sessionId, id)
      if (session.pointsEarned > 0) {
        db.prepare(`
          INSERT INTO account_point_transactions (
            profile_id, action_type, points_delta, balance_after, description, effect_type,
            effect_before, effect_after, reversible
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          id,
          'session_removed',
          -session.pointsEarned,
          points,
          `Removed game session: ${session.result || 'completed'}`,
          'points',
          JSON.stringify({ points: account.points }),
          JSON.stringify({ points }),
        )
      }
      audit(id, 'deleted', 'game_session', sessionId)
      return { deleted: sessionId, pointsRemoved: session.pointsEarned, balanceAfter: points }
    })()
  }

  function updateSession(sessionId, value, profileId) {
    const id = resolveProfile(profileId)
    const session = normalizeSession({ ...value, id: sessionId })
    if (session.heroId && !db.prepare('SELECT 1 FROM heroes WHERE id = ?').get(session.heroId)) {
      throw new Error('Hero not found.')
    }
    for (const souvenirId of session.souvenirIds) {
      if (!db.prepare('SELECT 1 FROM souvenirs WHERE id = ?').get(souvenirId)) throw new Error('Souvenir not found.')
    }
    return db.transaction(() => {
      const existing = db.prepare(`
        SELECT points_earned AS pointsEarned, result
        FROM game_sessions WHERE id = ? AND profile_id = ?
      `).get(sessionId, id)
      if (!existing) throw new Error('Game session not found.')
      const account = db.prepare('SELECT points FROM profile_accounts WHERE profile_id = ?').get(id)
      const delta = session.pointsEarned - existing.pointsEarned
      if (account.points + delta < 0) {
        throw new Error('Cannot change this session because the points it granted have already been spent.')
      }
      const points = account.points + delta
      db.prepare(`
        UPDATE game_sessions SET started_at = ?, duration_minutes = ?, points_earned = ?, difficulty = ?, hero_id = ?, result = ?, notes = ?
        WHERE id = ? AND profile_id = ?
      `).run(session.startedAt, session.durationMinutes, session.pointsEarned, session.difficulty, session.heroId,
        session.result, session.notes, sessionId, id)
      db.prepare('DELETE FROM game_session_souvenirs WHERE session_id = ?').run(sessionId)
      const linkSouvenir = db.prepare('INSERT INTO game_session_souvenirs (session_id, souvenir_id) VALUES (?, ?)')
      for (const souvenirId of session.souvenirIds) linkSouvenir.run(sessionId, souvenirId)
      markSessionSouvenirsCompleted(session.souvenirIds)
      markSessionHeroCompleted(session)
      if (delta !== 0) {
        db.prepare('UPDATE profile_accounts SET points = ? WHERE profile_id = ?').run(points, id)
        db.prepare(`
          INSERT INTO account_point_transactions (
            profile_id, action_type, points_delta, balance_after, description, effect_type,
            effect_before, effect_after, reversible
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          id,
          'session_updated',
          delta,
          points,
          `Edited game session: ${session.result || 'completed'}`,
          'points',
          JSON.stringify({ points: account.points }),
          JSON.stringify({ points }),
        )
      }
      audit(id, 'updated', 'game_session', sessionId, session)
      return { ...session, id: sessionId, profileId: id, pointsChange: delta, balanceAfter: points }
    })()
  }

  function listSnapshots(profileId) {
    const id = resolveProfile(profileId)
    return db.prepare(`
      SELECT id, captured_at AS capturedAt, level, points, next_upgrade_cost AS nextUpgradeCost, metadata
      FROM account_snapshots WHERE profile_id = ? ORDER BY captured_at DESC, id DESC
    `).all(id).map((row) => ({ ...row, metadata: parseJson(row.metadata, 'snapshot metadata') }))
  }

  function saveSnapshot(value, profileId) {
    const id = resolveProfile(profileId)
    const snapshot = normalizeSnapshot(value)
    db.prepare(`
      INSERT INTO account_snapshots (id, profile_id, captured_at, level, points, next_upgrade_cost, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(snapshot.id, id, snapshot.capturedAt, snapshot.level, snapshot.points,
      snapshot.nextUpgradeCost, snapshot.metadata)
    audit(id, 'created', 'account_snapshot', snapshot.id, snapshot)
    return { ...snapshot, profileId: id, metadata: parseJson(snapshot.metadata, 'snapshot metadata') }
  }

  function listPresets(profileId) {
    const id = resolveProfile(profileId)
    return db.prepare(`
      SELECT id, name, filters FROM filter_presets WHERE profile_id = ? ORDER BY name COLLATE NOCASE, id
    `).all(id).map((row) => ({ ...row, filters: parseJson(row.filters, 'preset filters') }))
  }

  function savePreset(value, profileId) {
    const id = resolveProfile(profileId)
    const preset = normalizePreset(value)
    db.prepare('INSERT INTO filter_presets (id, profile_id, name, filters) VALUES (?, ?, ?, ?)')
      .run(preset.id, id, preset.name, preset.filters)
    audit(id, 'created', 'filter_preset', preset.id, preset)
    return { ...preset, profileId: id, filters: parseJson(preset.filters, 'preset filters') }
  }

  function deletePreset(presetId, profileId) {
    const id = resolveProfile(profileId)
    const result = db.prepare('DELETE FROM filter_presets WHERE id = ? AND profile_id = ?').run(presetId, id)
    if (!result.changes) throw new Error('Filter preset not found.')
    audit(id, 'deleted', 'filter_preset', presetId)
    return { deleted: presetId }
  }

  function getPreferences(profileId) {
    const id = resolveProfile(profileId)
    const row = db.prepare('SELECT preferences FROM ui_preferences WHERE profile_id = ?').get(id)
    return { profileId: id, preferences: row ? parseJson(row.preferences, 'UI preferences') : {} }
  }

  function setPreferences(value, profileId) {
    const id = resolveProfile(profileId)
    const preferences = jsonText(value, 'preferences')
    db.prepare(`
      INSERT INTO ui_preferences (profile_id, preferences) VALUES (?, ?)
      ON CONFLICT(profile_id) DO UPDATE SET preferences = excluded.preferences, updated_at = ?
    `).run(id, preferences, isoNow())
    audit(id, 'updated', 'ui_preferences', id, value)
    return { profileId: id, preferences: parseJson(preferences, 'UI preferences') }
  }

  function listRuleProfiles(profileId) {
    const id = resolveProfile(profileId)
    return db.prepare(`
      SELECT id, name, points_per_win AS pointsPerWin, points_per_loss AS pointsPerLoss,
        average_match_minutes AS averageMatchMinutes
      FROM point_rule_profiles WHERE profile_id = ? ORDER BY name COLLATE NOCASE, id
    `).all(id)
  }

  function saveRuleProfile(value, profileId) {
    const id = resolveProfile(profileId)
    const profile = normalizeRuleProfile(value)
    db.prepare(`
      INSERT INTO point_rule_profiles
        (id, profile_id, name, points_per_win, points_per_loss, average_match_minutes)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(profile.id, id, profile.name, profile.pointsPerWin, profile.pointsPerLoss,
      profile.averageMatchMinutes)
    audit(id, 'created', 'point_rule_profile', profile.id, profile)
    return { ...profile, profileId: id }
  }

  function deleteRuleProfile(ruleProfileId, profileId) {
    const id = resolveProfile(profileId)
    const result = db.prepare(`
      DELETE FROM point_rule_profiles WHERE id = ? AND profile_id = ?
    `).run(ruleProfileId, id)
    if (!result.changes) throw new Error('Point-rule profile not found.')
    audit(id, 'deleted', 'point_rule_profile', ruleProfileId)
    return { deleted: ruleProfileId }
  }

  function listHistory(profileId) {
    const scope = profileId ? 'profile_id = ?' : OWNED
    const args = profileId ? [resolveProfile(profileId)] : [userId]
    return db.prepare(`
      SELECT id, profile_id AS profileId, action, entity_type AS entityType, entity_id AS entityId,
        details, created_at AS createdAt FROM activity_history WHERE ${scope} ORDER BY id DESC LIMIT 1000
    `).all(...args).map((row) => ({ ...row, details: parseJson(row.details, 'activity details') }))
  }

  function backup() {
    const selected = {
      profiles: listProfiles(),
      activeProfileId: activeProfile.get()?.activeProfileId ?? null,
      souvenirPreferences: db.prepare(`
        SELECT profile_id AS profileId, souvenir_id AS souvenirId, wishlist, priority, notes,
          group_name AS groupName
        FROM souvenir_preferences WHERE ${OWNED} ORDER BY profile_id, souvenir_id
      `).all(userId).map((row) => ({ ...row, wishlist: Boolean(row.wishlist), group: row.groupName })),
      heroPreferences: db.prepare(`
        SELECT profile_id AS profileId, hero_id AS heroId, group_name AS groupName, notes
        FROM hero_preferences WHERE ${OWNED} ORDER BY profile_id, hero_id
      `).all(userId).map(({ groupName, ...row }) => ({ ...row, group: groupName })),
      collectionGoals: db.prepare(`
        SELECT id, profile_id AS profileId, name, target_count AS targetCount, category, deadline, active
        FROM collection_goals WHERE ${OWNED} ORDER BY id
      `).all(userId).map((row) => ({ ...row, active: Boolean(row.active) })),
      gameSessions: db.prepare(`
        SELECT id, profile_id AS profileId, started_at AS startedAt, duration_minutes AS durationMinutes,
          points_earned AS pointsEarned, hero_id AS heroId, result, notes
        FROM game_sessions WHERE ${OWNED} ORDER BY id
      `).all(userId).map((row) => ({
        ...row,
        souvenirIds: db.prepare('SELECT souvenir_id FROM game_session_souvenirs WHERE session_id = ? ORDER BY souvenir_id')
          .pluck().all(row.id),
      })),
      filterPresets: db.prepare(`
        SELECT id, profile_id AS profileId, name, filters FROM filter_presets WHERE ${OWNED} ORDER BY id
      `).all(userId).map((row) => ({ ...row, filters: parseJson(row.filters, 'preset filters') })),
      uiPreferences: db.prepare(`
        SELECT profile_id AS profileId, preferences FROM ui_preferences WHERE ${OWNED} ORDER BY profile_id
      `).all(userId).map((row) => ({ ...row, preferences: parseJson(row.preferences, 'UI preferences') })),
      pointRuleProfiles: db.prepare(`
        SELECT id, profile_id AS profileId, name, points_per_win AS pointsPerWin,
          points_per_loss AS pointsPerLoss, average_match_minutes AS averageMatchMinutes
        FROM point_rule_profiles WHERE ${OWNED} ORDER BY id
      `).all(userId),
      activityHistory: db.prepare(`
        SELECT id, profile_id AS profileId, action, entity_type AS entityType, entity_id AS entityId,
          details, created_at AS createdAt FROM activity_history WHERE ${OWNED} ORDER BY id
      `).all(userId).map((row) => ({ ...row, details: parseJson(row.details, 'activity details') })),
    }
    const snapshots = db.prepare(`
      SELECT id, profile_id AS profileId, captured_at AS capturedAt, level, points,
        next_upgrade_cost AS nextUpgradeCost, metadata FROM account_snapshots WHERE ${OWNED} ORDER BY id
    `).all(userId).map((row) => ({ ...row, metadata: parseJson(row.metadata, 'snapshot metadata') }))
    selected.accountSnapshots = snapshots
    return {
      version: 1,
      createdAt: isoNow(),
      account: db.prepare(`
        SELECT level, points, next_upgrade_cost AS nextUpgradeCost, points_per_win AS pointsPerWin,
          points_per_loss AS pointsPerLoss, average_match_minutes AS averageMatchMinutes
        FROM profile_accounts
        WHERE profile_id = (SELECT active_profile_id FROM user_state WHERE user_id = ?)
      `).get(userId),
      souvenirs: db.prepare(`
        SELECT s.id, s.name, s.category, s.description, COALESCE(us.completed, 0) AS completed,
          us.collected_at AS collectedAt, s.source_data AS sourceData
        FROM souvenirs s
        LEFT JOIN user_souvenirs us ON us.souvenir_id = s.id AND us.user_id = ?
        ORDER BY s.id
      `).all(userId).map((row) => ({ ...row, completed: Boolean(row.completed), sourceData: parseJson(row.sourceData, 'source data') })),
      heroes: db.prepare(`
        SELECT h.id, h.name, h.tier, h.icon_url AS iconUrl, COALESCE(uh.unlocked, 0) AS unlocked, COALESCE(uh.completed, 0) AS completed
        FROM heroes h
        LEFT JOIN user_heroes uh ON uh.hero_id = h.id AND uh.user_id = ?
        ORDER BY h.id
      `).all(userId).map((row) => ({ ...row, unlocked: Boolean(row.unlocked), completed: Boolean(row.completed) })),
      souvenirHeroes: db.prepare('SELECT souvenir_id AS souvenirId, hero_id AS heroId, role FROM souvenir_heroes ORDER BY souvenir_id, hero_id, role').all(),
      pointTransactions: db.prepare(`
        SELECT id, profile_id AS profileId, created_at AS createdAt, action_type AS actionType, points_delta AS pointsDelta,
          balance_after AS balanceAfter, description, effect_type AS effectType, effect_id AS effectId,
          effect_before AS effectBefore, effect_after AS effectAfter, reversed, reversible, reversal_of_id AS reversalOfId
        FROM account_point_transactions WHERE ${OWNED} ORDER BY id
      `).all(userId).map((row) => ({
        ...row,
        reversed: Boolean(row.reversed),
        reversible: Boolean(row.reversible),
        effectBefore: parseJson(row.effectBefore, 'transaction effect'),
        effectAfter: parseJson(row.effectAfter, 'transaction effect'),
      })),
      profileAccounts: db.prepare(`
        SELECT profile_id AS profileId, level, points, next_upgrade_cost AS nextUpgradeCost,
          points_per_win AS pointsPerWin, points_per_loss AS pointsPerLoss,
          average_match_minutes AS averageMatchMinutes
        FROM profile_accounts WHERE ${OWNED} ORDER BY profile_id
      `).all(userId),
      ...selected,
    }
  }

  // Restores only this user's data. Shared catalog rows are added when missing and never removed.
  function restore(value) {
    const source = normalizeBackup(value)
    if (source.account && (typeof source.account !== 'object' || Array.isArray(source.account))) {
      throw new Error('backup.account must be an object.')
    }
    return db.transaction(() => {
      db.prepare(`DELETE FROM activity_history WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM ui_preferences WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM point_rule_profiles WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM filter_presets WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM account_snapshots WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM game_sessions WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM collection_goals WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM souvenir_preferences WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM hero_preferences WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM account_point_transactions WHERE ${OWNED}`).run(userId)
      db.prepare(`DELETE FROM profile_accounts WHERE ${OWNED}`).run(userId)
      db.prepare('DELETE FROM user_state WHERE user_id = ?').run(userId)
      db.prepare('DELETE FROM profiles WHERE user_id = ?').run(userId)
      db.prepare('DELETE FROM user_souvenirs WHERE user_id = ?').run(userId)
      db.prepare('DELETE FROM user_heroes WHERE user_id = ?').run(userId)

      const profileOwner = db.prepare('SELECT user_id AS userId FROM profiles WHERE id = ?')
      const insertProfile = db.prepare('INSERT INTO profiles (id, user_id, name) VALUES (?, ?, ?)')
      for (const raw of source.profiles) {
        const profile = normalizeProfile(raw)
        if (profileOwner.get(profile.id)) throw new Error(`Profile id "${profile.id}" is already in use.`)
        insertProfile.run(profile.id, userId, profile.name)
      }
      db.prepare('INSERT INTO user_state (user_id, active_profile_id) VALUES (?, ?)').run(userId, source.activeProfileId)
      const insertSouvenir = db.prepare(`
        INSERT OR IGNORE INTO souvenirs (id, name, category, description, source_data) VALUES (?, ?, ?, ?, ?)
      `)
      const insertUserSouvenir = db.prepare(`
        INSERT INTO user_souvenirs (user_id, souvenir_id, completed, collected_at) VALUES (?, ?, ?, ?)
      `)
      for (const item of source.souvenirs ?? []) {
        insertSouvenir.run(item.id, item.name, item.category ?? '', item.description ?? '',
          JSON.stringify(item.sourceData ?? {}))
        insertUserSouvenir.run(userId, item.id, Number(Boolean(item.completed)), item.collectedAt ?? null)
      }
      const insertHero = db.prepare('INSERT OR IGNORE INTO heroes (id, name, tier, icon_url) VALUES (?, ?, ?, ?)')
      const insertUserHero = db.prepare('INSERT INTO user_heroes (user_id, hero_id, unlocked, completed) VALUES (?, ?, ?, ?)')
      for (const hero of source.heroes ?? []) {
        insertHero.run(hero.id, hero.name, hero.tier ?? '', hero.iconUrl ?? '')
        insertUserHero.run(userId, hero.id, Number(Boolean(hero.unlocked)), Number(Boolean(hero.completed)))
      }
      const insertLink = db.prepare('INSERT OR IGNORE INTO souvenir_heroes (souvenir_id, hero_id, role) VALUES (?, ?, ?)')
      for (const link of source.souvenirHeroes ?? []) insertLink.run(link.souvenirId, link.heroId, link.role)

      // Transaction ids are reassigned because the table is shared; reversal links follow the new ids.
      const insertTransaction = db.prepare(`
        INSERT INTO account_point_transactions
          (profile_id, created_at, action_type, points_delta, balance_after, description, effect_type, effect_id,
           effect_before, effect_after, reversed, reversible, reversal_of_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const newTransactionIds = new Map()
      const transactions = [...(source.pointTransactions ?? [])].sort((a, b) => a.id - b.id)
      for (const transaction of transactions) {
        const reversalOfId = transaction.reversalOfId == null ? null : (newTransactionIds.get(transaction.reversalOfId) ?? null)
        const result = insertTransaction.run(transaction.profileId, transaction.createdAt, transaction.actionType,
          transaction.pointsDelta, transaction.balanceAfter, transaction.description, transaction.effectType,
          transaction.effectId, JSON.stringify(transaction.effectBefore), JSON.stringify(transaction.effectAfter),
          Number(Boolean(transaction.reversed)), Number(Boolean(transaction.reversible)), reversalOfId)
        newTransactionIds.set(transaction.id, result.lastInsertRowid)
      }
      const insertProfileAccount = db.prepare(`
        INSERT INTO profile_accounts (
          profile_id, level, points, next_upgrade_cost, points_per_win, points_per_loss, average_match_minutes
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      for (const account of source.profileAccounts) {
        insertProfileAccount.run(account.profileId, account.level, account.points,
          account.nextUpgradeCost, account.pointsPerWin, account.pointsPerLoss, account.averageMatchMinutes)
      }
      if (source.account) {
        const account = source.account
        db.prepare(`
          UPDATE profile_accounts SET level = ?, points = ?, next_upgrade_cost = ?, points_per_win = ?,
            points_per_loss = ?, average_match_minutes = ?
          WHERE profile_id = (SELECT active_profile_id FROM user_state WHERE user_id = ?)
        `).run(integer(account.level, 'account.level', 0, 80), integer(account.points, 'account.points', 0),
          account.nextUpgradeCost === null ? null : integer(account.nextUpgradeCost, 'account.nextUpgradeCost', 0),
          integer(account.pointsPerWin, 'account.pointsPerWin', 0),
          integer(account.pointsPerLoss, 'account.pointsPerLoss', 0),
          account.averageMatchMinutes, userId)
      }
      const insertPreference = db.prepare(`
        INSERT INTO souvenir_preferences (profile_id, souvenir_id, wishlist, priority, notes, group_name)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      for (const preference of source.souvenirPreferences) {
        insertPreference.run(preference.profileId, preference.souvenirId,
          Number(Boolean(preference.wishlist)), preference.priority, preference.notes, preference.group ?? '')
      }
      const insertHeroPreference = db.prepare(`
        INSERT INTO hero_preferences (profile_id, hero_id, group_name, notes)
        VALUES (?, ?, ?, ?)
      `)
      for (const preference of source.heroPreferences) {
        insertHeroPreference.run(preference.profileId, preference.heroId,
          preference.group ?? '', preference.notes ?? '')
      }
      const insertGoal = db.prepare(`
        INSERT INTO collection_goals (id, profile_id, name, target_count, category, deadline, active)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      for (const raw of source.collectionGoals) {
        const goal = normalizeGoal(raw)
        insertGoal.run(goal.id, raw.profileId, goal.name, goal.targetCount, goal.category, goal.deadline, Number(goal.active))
      }
      const insertSession = db.prepare(`
        INSERT INTO game_sessions (id, profile_id, started_at, duration_minutes, points_earned, hero_id, result, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const insertSessionSouvenir = db.prepare('INSERT INTO game_session_souvenirs (session_id, souvenir_id) VALUES (?, ?)')
      for (const raw of source.gameSessions) {
        const session = normalizeSession(raw)
        insertSession.run(session.id, raw.profileId, session.startedAt, session.durationMinutes,
          session.pointsEarned, session.heroId, session.result, session.notes)
        for (const souvenirId of session.souvenirIds) insertSessionSouvenir.run(session.id, souvenirId)
      }
      const insertSnapshot = db.prepare(`
        INSERT INTO account_snapshots (id, profile_id, captured_at, level, points, next_upgrade_cost, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      for (const raw of source.accountSnapshots) {
        const snapshot = normalizeSnapshot(raw)
        insertSnapshot.run(snapshot.id, raw.profileId, snapshot.capturedAt, snapshot.level,
          snapshot.points, snapshot.nextUpgradeCost, snapshot.metadata)
      }
      const insertPreset = db.prepare('INSERT INTO filter_presets (id, profile_id, name, filters) VALUES (?, ?, ?, ?)')
      for (const raw of source.filterPresets) {
        const preset = normalizePreset(raw)
        insertPreset.run(preset.id, raw.profileId, preset.name, preset.filters)
      }
      const insertUi = db.prepare('INSERT INTO ui_preferences (profile_id, preferences) VALUES (?, ?)')
      for (const raw of source.uiPreferences) insertUi.run(raw.profileId, jsonText(raw.preferences, 'preferences'))
      const insertRuleProfile = db.prepare(`
        INSERT INTO point_rule_profiles
          (id, profile_id, name, points_per_win, points_per_loss, average_match_minutes)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      for (const raw of source.pointRuleProfiles) {
        const profile = normalizeRuleProfile(raw)
        insertRuleProfile.run(profile.id, raw.profileId, profile.name, profile.pointsPerWin,
          profile.pointsPerLoss, profile.averageMatchMinutes)
      }
      const insertAudit = db.prepare(`
        INSERT INTO activity_history (profile_id, action, entity_type, entity_id, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      for (const row of source.activityHistory) {
        insertAudit.run(row.profileId, row.action, row.entityType, row.entityId,
          jsonText(row.details, 'details'), row.createdAt)
      }
      return { restored: true, profiles: source.profiles.length, souvenirs: (source.souvenirs ?? []).length }
    })()
  }

  function validateCatalog() {
    const issues = []
    const items = db.prepare('SELECT id, name, category, description, source_data AS sourceData FROM souvenirs').all()
    const heroIds = new Set(db.prepare('SELECT id FROM heroes').all().map((row) => row.id))
    for (const item of items) {
      if (!item.id || !item.name) issues.push({ type: 'invalid_item', id: item.id, message: 'Item id and name are required.' })
      let source
      try {
        source = parseJson(item.sourceData, 'source data')
      } catch (error) {
        issues.push({ type: 'invalid_source_data', id: item.id, message: error.message })
        continue
      }
      for (const heroId of [...(source.mainHeroes ?? []), ...(source.flexHeroes ?? []), ...(source.onlyHero ? [source.onlyHero] : [])]) {
        if (!heroIds.has(heroId)) {
          issues.push({ type: 'unknown_hero', id: item.id, heroId, message: `Unknown hero "${heroId}".` })
        }
      }
    }
    const orphanLinks = db.prepare(`
      SELECT sh.souvenir_id AS souvenirId, sh.hero_id AS heroId
      FROM souvenir_heroes sh
      LEFT JOIN souvenirs s ON s.id = sh.souvenir_id
      LEFT JOIN heroes h ON h.id = sh.hero_id
      WHERE s.id IS NULL OR h.id IS NULL
    `).all()
    for (const link of orphanLinks) {
      issues.push({ type: 'orphan_link', id: link.souvenirId, heroId: link.heroId, message: 'Souvenir/hero link is orphaned.' })
    }
    return { valid: issues.length === 0, itemCount: items.length, issueCount: issues.length, issues }
  }

  function integrityCheck() {
    const integrity = db.pragma('integrity_check').map((row) => row.integrity_check)
    const foreignKeys = db.pragma('foreign_key_check').map((row) => ({
      table: row.table,
      rowId: row.rowid,
      parent: row.parent,
      foreignKey: row.fkid,
    }))
    return {
      ok: integrity.length === 1 && integrity[0] === 'ok' && foreignKeys.length === 0,
      integrity,
      foreignKeyIssues: foreignKeys,
    }
  }

  // Catalog-level import: the shared catalog changes for every user. Completion state is not imported here.
  function importWithResolution(items, resolution) {
    if (!['skip', 'overwrite', 'merge'].includes(resolution)) throw new Error('resolution must be skip, overwrite, or merge.')
    if (!Array.isArray(items) || items.length > MAX_ROWS) throw new Error('Import items are invalid.')
    return db.transaction((records) => {
      let created = 0
      let updated = 0
      let skipped = 0
      const existing = db.prepare('SELECT id, name, category, description, source_data AS sourceData FROM souvenirs WHERE id = ?')
      const upsert = db.prepare(`
        INSERT INTO souvenirs (id, name, category, description, source_data)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, category = excluded.category,
          description = excluded.description, source_data = excluded.source_data, updated_at = CURRENT_TIMESTAMP
      `)
      const merge = db.prepare(`
        UPDATE souvenirs SET name = CASE WHEN ? <> '' THEN ? ELSE name END,
          category = CASE WHEN ? <> '' THEN ? ELSE category END,
          description = CASE WHEN ? <> '' THEN ? ELSE description END,
          source_data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `)
      for (const item of records) {
        const previous = existing.get(item.id)
        if (!previous) {
          upsert.run(item.id, item.name, item.category, item.description, JSON.stringify(item.sourceData ?? {}))
          created += 1
        } else if (resolution === 'skip') {
          skipped += 1
        } else if (resolution === 'overwrite') {
          upsert.run(item.id, item.name, item.category, item.description, JSON.stringify(item.sourceData ?? {}))
          updated += 1
        } else {
          merge.run(item.name, item.name, item.category, item.category, item.description, item.description,
            JSON.stringify({ ...parseJson(previous.sourceData, 'source data'), ...(item.sourceData ?? {}) }), item.id)
          updated += 1
        }
      }
      return { created, updated, skipped, total: db.prepare('SELECT COUNT(*) AS count FROM souvenirs').get().count }
    })(items)
  }

  function compactDatabase() {
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.exec('VACUUM')
    return { compacted: true }
  }

  // Clears only this user's completion state.
  function resetCollectionProgress() {
    return db.transaction(() => {
      db.prepare('DELETE FROM user_souvenirs WHERE user_id = ?').run(userId)
      audit(resolveProfile(), 'reset', 'collection_progress')
      return { reset: true }
    })()
  }

  function resetAccount() {
    return db.transaction(() => {
      db.prepare(`
        UPDATE profile_accounts SET level = 34, points = 1, next_upgrade_cost = 88,
          points_per_win = 0, points_per_loss = 0, average_match_minutes = 40
        WHERE profile_id = ?
      `).run(resolveProfile())
      db.prepare('DELETE FROM account_point_transactions WHERE profile_id = ?').run(resolveProfile())
      audit(resolveProfile(), 'reset', 'account')
      return { reset: true }
    })()
  }

  return {
    listProfiles, createProfile, updateProfile, deleteProfile, setActiveProfile,
    listPreferences, setPreference, listHeroPreferences, setHeroPreference,
    listGoals, saveGoal, updateGoal, deleteGoal,
    listSessions, saveSession, updateSession, deleteSession, listSnapshots, saveSnapshot,
    listPresets, savePreset, deletePreset, getPreferences, setPreferences, listHistory,
    listRuleProfiles, saveRuleProfile, deleteRuleProfile,
    backup, restore, validateCatalog, integrityCheck, importWithResolution,
    compactDatabase, resetCollectionProgress, resetAccount,
  }
}
