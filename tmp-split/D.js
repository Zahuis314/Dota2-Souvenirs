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
      `).all(userId),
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
        SELECT h.id, h.name, h.tier, h.icon_url AS iconUrl, COALESCE(uh.unlocked, 0) AS unlocked
        FROM heroes h
        LEFT JOIN user_heroes uh ON uh.hero_id = h.id AND uh.user_id = ?
        ORDER BY h.id
      `).all(userId).map((row) => ({ ...row, unlocked: Boolean(row.unlocked) })),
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
      const insertUserHero = db.prepare('INSERT INTO user_heroes (user_id, hero_id, unlocked) VALUES (?, ?, ?)')
      for (const hero of source.heroes ?? []) {
        insertHero.run(hero.id, hero.name, hero.tier ?? '', hero.iconUrl ?? '')
        insertUserHero.run(userId, hero.id, Number(Boolean(hero.unlocked)))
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
      for (const raw of source.gameSessions) {
        const session = normalizeSession(raw)
        insertSession.run(session.id, raw.profileId, session.startedAt, session.durationMinutes,
          session.pointsEarned, session.heroId, session.result, session.notes)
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
    listSessions, saveSession, deleteSession, listSnapshots, saveSnapshot,
    listPresets, savePreset, deletePreset, getPreferences, setPreferences, listHistory,
    listRuleProfiles, saveRuleProfile, deleteRuleProfile,
    backup, restore, validateCatalog, integrityCheck, importWithResolution,
    compactDatabase, resetCollectionProgress, resetAccount,
  }
}
