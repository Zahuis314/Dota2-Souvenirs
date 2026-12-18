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
      hero_id TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS game_sessions_profile ON game_sessions(profile_id, started_at DESC);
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

