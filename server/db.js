import { createFeatureDatabase, initializeFeatureSchema } from './features.js'

const MAX_ACCOUNT_LEVEL = 80
const INITIAL_ACCOUNT_LEVEL = 34
const INITIAL_POINTS = 1
const INITIAL_UPGRADE_COST = 88
const UPGRADE_COST_INCREMENT = 2
const HERO_UNLOCK_COST = 100
const DEFAULT_PROFILE_NAME = 'Default profile'

// One shared database for every user. The catalog (souvenirs, heroes) is shared;
// completion and unlock state is stored per user; profiles and accounts are scoped by user.
export function initializeDatabase(db) {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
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
    CREATE TABLE IF NOT EXISTS souvenirs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      source_data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS heroes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tier TEXT NOT NULL DEFAULT '',
      icon_url TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS souvenir_heroes (
      souvenir_id TEXT NOT NULL REFERENCES souvenirs(id) ON DELETE CASCADE,
      hero_id TEXT NOT NULL REFERENCES heroes(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('main', 'flex')),
      PRIMARY KEY (souvenir_id, hero_id, role)
    );
    CREATE INDEX IF NOT EXISTS souvenir_heroes_by_hero ON souvenir_heroes(hero_id);
    CREATE TABLE IF NOT EXISTS user_souvenirs (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      souvenir_id TEXT NOT NULL REFERENCES souvenirs(id) ON DELETE CASCADE,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      collected_at TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, souvenir_id)
    );
    CREATE TABLE IF NOT EXISTS user_heroes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      hero_id TEXT NOT NULL REFERENCES heroes(id) ON DELETE CASCADE,
      unlocked INTEGER NOT NULL DEFAULT 0 CHECK (unlocked IN (0, 1)),
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      PRIMARY KEY (user_id, hero_id)
    );
  `)
  // Databases created before hero completion existed need the column added in place.
  if (!db.prepare('PRAGMA table_info(user_heroes)').all().some((column) => column.name === 'completed')) {
    db.exec('ALTER TABLE user_heroes ADD COLUMN completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))')
  }
  initializeFeatureSchema(db)

  // ---- Shared catalog statements ----
  const existingItem = db.prepare('SELECT 1 FROM souvenirs WHERE id = ?')
  const saveItem = db.prepare(`
    INSERT INTO souvenirs (id, name, category, description, source_data)
    VALUES (@id, @name, @category, @description, @sourceData)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      description = excluded.description,
      source_data = excluded.source_data,
      updated_at = CURRENT_TIMESTAMP
  `)
  const existingHero = db.prepare('SELECT 1 FROM heroes WHERE id = ?')
  const saveHero = db.prepare(`
    INSERT INTO heroes (id, name, tier, icon_url)
    VALUES (@id, @name, @tier, @iconUrl)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      tier = excluded.tier,
      icon_url = excluded.icon_url
  `)
  const removeHeroLinks = db.prepare('DELETE FROM souvenir_heroes WHERE souvenir_id = ?')
  const saveHeroLink = db.prepare(`
    INSERT OR IGNORE INTO souvenir_heroes (souvenir_id, hero_id, role)
    VALUES (?, ?, ?)
  `)

  function applyItems(items) {
    let created = 0
    let updated = 0
    for (const item of items) {
      if (existingItem.get(item.id)) updated += 1
      else created += 1
      saveItem.run({
        ...item,
        sourceData: JSON.stringify(item.sourceData ?? {}),
      })
    }
    return { created, updated }
  }

  function applyHeroes(heroes) {
    let created = 0
    let updated = 0
    for (const hero of heroes) {
      if (existingHero.get(hero.id)) updated += 1
      else created += 1
      saveHero.run(hero)
    }
    return { created, updated }
  }

  // ---- Profile bootstrap ----
  const selectAnyProfile = db.prepare('SELECT 1 FROM profiles WHERE user_id = ? LIMIT 1')
  const insertProfile = db.prepare('INSERT INTO profiles (id, user_id, name) VALUES (?, ?, ?)')
  const insertAccount = db.prepare('INSERT INTO profile_accounts (profile_id, level, points) VALUES (?, ?, ?)')
  const setActiveProfile = db.prepare(`
    INSERT INTO user_state (user_id, active_profile_id) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET active_profile_id = excluded.active_profile_id
  `)

  // A user with no profiles gets one default profile, so every user starts from the same state.
  function ensureDefaultProfile(userId) {
    if (selectAnyProfile.get(userId)) return
    const profileId = `default-${userId}`
    db.transaction(() => {
      insertProfile.run(profileId, userId, DEFAULT_PROFILE_NAME)
      insertAccount.run(profileId, INITIAL_ACCOUNT_LEVEL, INITIAL_POINTS)
      setActiveProfile.run(userId, profileId)
    })()
  }

  // ---- Per-user statements (userId is always bound explicitly) ----
  function createUserView(userId) {
    const features = createFeatureDatabase(db, userId)

    const selectActive = db.prepare('SELECT active_profile_id AS activeProfileId FROM user_state WHERE user_id = ?')
    const activeProfileId = () => selectActive.get(userId)?.activeProfileId

    const readItem = (row) => {
      if (!row) return null
      const sourceData = JSON.parse(row.source_data || '{}')

      return {
        ...sourceData,
        id: row.id,
        name: row.name,
        category: row.category,
        primaryCategory: row.category,
        description: row.description,
        completed: Boolean(row.completed),
        collectedAt: row.collected_at || null,
        iconUrl: typeof sourceData.iconUrl === 'string' ? sourceData.iconUrl : '',
        poolType: typeof sourceData.poolType === 'string' ? sourceData.poolType : '',
        tags: Array.isArray(sourceData.tags) ? sourceData.tags : [],
      }
    }
    const selectItems = db.prepare(`
      SELECT s.id, s.name, s.category, s.description, COALESCE(us.completed, 0) AS completed,
        us.collected_at AS collected_at, s.source_data
      FROM souvenirs s
      LEFT JOIN user_souvenirs us ON us.souvenir_id = s.id AND us.user_id = ?
      ORDER BY s.name COLLATE NOCASE, s.id
    `)
    const selectItem = db.prepare(`
      SELECT s.id, s.name, s.category, s.description, COALESCE(us.completed, 0) AS completed,
        us.collected_at AS collected_at, s.source_data
      FROM souvenirs s
      LEFT JOIN user_souvenirs us ON us.souvenir_id = s.id AND us.user_id = ?
      WHERE s.id = ?
    `)
    const upsertCompletion = db.prepare(`
      INSERT INTO user_souvenirs (user_id, souvenir_id, completed, collected_at, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, souvenir_id) DO UPDATE SET
        completed = excluded.completed,
        collected_at = CASE
          WHEN excluded.completed = 1 THEN COALESCE(user_souvenirs.collected_at, excluded.collected_at)
          ELSE NULL
        END,
        updated_at = CURRENT_TIMESTAMP
    `)
    const selectHeroLinks = db.prepare(`
      SELECT sh.souvenir_id, h.id, h.name, h.tier, COALESCE(uh.unlocked, 0) AS unlocked, sh.role
      FROM souvenir_heroes sh
      JOIN heroes h ON h.id = sh.hero_id
      LEFT JOIN user_heroes uh ON uh.hero_id = h.id AND uh.user_id = ?
      ORDER BY h.name COLLATE NOCASE, sh.role
    `)
    const selectHero = db.prepare(`
      SELECT h.id, h.name, h.tier, h.icon_url AS iconUrl, COALESCE(uh.unlocked, 0) AS unlocked,
        COALESCE(uh.completed, 0) AS completed
      FROM heroes h
      LEFT JOIN user_heroes uh ON uh.hero_id = h.id AND uh.user_id = ?
      WHERE h.id = ?
    `)
    const selectHeroes = db.prepare(`
      SELECT h.id, h.name, h.tier, h.icon_url AS iconUrl, COALESCE(uh.unlocked, 0) AS unlocked,
        COALESCE(uh.completed, 0) AS completed
      FROM heroes h
      LEFT JOIN user_heroes uh ON uh.hero_id = h.id AND uh.user_id = ?
      ORDER BY h.name COLLATE NOCASE, h.id
    `)
    const saveHeroUnlock = db.prepare(`
      INSERT INTO user_heroes (user_id, hero_id, unlocked) VALUES (?, ?, ?)
      ON CONFLICT(user_id, hero_id) DO UPDATE SET unlocked = excluded.unlocked
    `)
    const saveHeroCompletion = db.prepare(`
      INSERT INTO user_heroes (user_id, hero_id, completed) VALUES (?, ?, ?)
      ON CONFLICT(user_id, hero_id) DO UPDATE SET completed = excluded.completed
    `)
    const selectAccount = db.prepare(`
      SELECT
        level,
        points,
        next_upgrade_cost AS nextUpgradeCost,
        points_per_win AS pointsPerWin,
        points_per_loss AS pointsPerLoss,
        average_match_minutes AS averageMatchMinutes
      FROM profile_accounts
      WHERE profile_id = ?
    `)
    const saveAccountPoints = db.prepare('UPDATE profile_accounts SET points = ? WHERE profile_id = ?')
    const saveAccountSettings = db.prepare(`
      UPDATE profile_accounts
      SET level = ?, points = ?, next_upgrade_cost = ?
      WHERE profile_id = ?
    `)
    const saveGameRewards = db.prepare(`
      UPDATE profile_accounts
      SET points_per_win = ?, points_per_loss = ?, average_match_minutes = ?
      WHERE profile_id = ?
    `)
    const upgradeAccountRow = db.prepare(`
      UPDATE profile_accounts
      SET level = level + 1, points = points - ?, next_upgrade_cost = ?
      WHERE profile_id = ?
    `)
    const insertPointTransaction = db.prepare(`
      INSERT INTO account_point_transactions (
        profile_id,
        action_type,
        points_delta,
        balance_after,
        description,
        effect_type,
        effect_id,
        effect_before,
        effect_after,
        reversible,
        reversal_of_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const selectPointTransaction = db.prepare(`
      SELECT
        id,
        profile_id AS profileId,
        created_at AS createdAt,
        action_type AS actionType,
        points_delta AS pointsDelta,
        balance_after AS balanceAfter,
        description,
        effect_type AS effectType,
        effect_id AS effectId,
        effect_before AS effectBefore,
        effect_after AS effectAfter,
        reversed,
        reversible,
        reversal_of_id AS reversalOfId
      FROM account_point_transactions
      WHERE id = ? AND profile_id = ?
    `)
    const markPointTransactionReversed = db.prepare(`
      UPDATE account_point_transactions SET reversed = 1 WHERE id = ? AND profile_id = ?
    `)
    const selectPointTransactions = db.prepare(`
      SELECT
        id,
        profile_id AS profileId,
        created_at AS createdAt,
        action_type AS actionType,
        points_delta AS pointsDelta,
        balance_after AS balanceAfter,
        description,
        effect_type AS effectType,
        effect_id AS effectId,
        effect_before AS effectBefore,
        effect_after AS effectAfter,
        reversed,
        reversible,
        reversal_of_id AS reversalOfId
      FROM account_point_transactions
      WHERE profile_id = ?
      ORDER BY created_at DESC, id DESC
    `)
    const insertActivity = db.prepare(`
      INSERT INTO activity_history (profile_id, action, entity_type, entity_id, details)
      VALUES (?, ?, 'souvenir_completion', ?, ?)
    `)

    function attachHeroes(items) {
      if (items.length === 0) return items
      const heroMap = new Map(items.map((item) => [item.id, []]))
      for (const hero of selectHeroLinks.all(userId)) {
        const linkedHeroes = heroMap.get(hero.souvenir_id)
        if (linkedHeroes) {
          linkedHeroes.push({
            id: hero.id,
            name: hero.name,
            tier: hero.tier,
            role: hero.role,
            unlocked: Boolean(hero.unlocked),
          })
        }
      }
      return items.map((item) => ({ ...item, heroes: heroMap.get(item.id) }))
    }

    function accountEffect(account) {
      return {
        level: account.level,
        points: account.points,
        nextUpgradeCost: account.nextUpgradeCost,
      }
    }

    function readPointTransaction(row) {
      if (!row) return null
      return {
        ...row,
        reversed: Boolean(row.reversed),
        reversible: Boolean(row.reversible),
        effectBefore: JSON.parse(row.effectBefore),
        effectAfter: JSON.parse(row.effectAfter),
      }
    }

    function recordPointTransaction({
      actionType,
      pointsDelta,
      balanceAfter,
      description,
      effectType,
      effectId = '',
      effectBefore,
      effectAfter,
      reversible = true,
      reversalOfId = null,
    }) {
      const profileId = activeProfileId()
      const result = insertPointTransaction.run(
        profileId,
        actionType,
        pointsDelta,
        balanceAfter,
        description,
        effectType,
        effectId,
        JSON.stringify(effectBefore),
        JSON.stringify(effectAfter),
        Number(reversible),
        reversalOfId,
      )
      return readPointTransaction(selectPointTransaction.get(result.lastInsertRowid, profileId))
    }

    function getAccount() {
      const account = selectAccount.get(activeProfileId())
      const nextUpgradeCost = account.level >= MAX_ACCOUNT_LEVEL
        ? null
        : account.nextUpgradeCost ?? INITIAL_UPGRADE_COST + (account.level - INITIAL_ACCOUNT_LEVEL) * UPGRADE_COST_INCREMENT
      return {
        ...account,
        nextUpgradeCost,
        maxLevel: MAX_ACCOUNT_LEVEL,
        heroUnlockCost: HERO_UNLOCK_COST,
      }
    }

    function listPointTransactions() {
      return selectPointTransactions.all(activeProfileId()).map(readPointTransaction)
    }

    function reversePointTransaction(id) {
      return db.transaction((transactionId) => {
        const profileId = activeProfileId()
        const transaction = readPointTransaction(selectPointTransaction.get(transactionId, profileId))
        if (!transaction) return { status: 'not_found' }
        if (transaction.reversed) return { status: 'already_reversed' }
        if (!transaction.reversible) return { status: 'not_reversible' }

        const currentAccount = selectAccount.get(profileId)
        const currentEffect = accountEffect(getAccount())
        let effectMatches = false
        if (transaction.effectType === 'points') {
          effectMatches = currentAccount.points === transaction.effectAfter.points
        } else if (transaction.effectType === 'account' || transaction.effectType === 'upgrade') {
          effectMatches = JSON.stringify(currentEffect) === JSON.stringify(transaction.effectAfter)
        } else if (transaction.effectType === 'hero') {
          const hero = selectHero.get(userId, transaction.effectId)
          effectMatches = Boolean(hero) &&
            hero.unlocked === Number(transaction.effectAfter.unlocked)
        }
        if (!effectMatches) return { status: 'state_changed' }

        const reversedPoints = -transaction.pointsDelta
        const updatedPoints = currentAccount.points + reversedPoints
        if (!Number.isSafeInteger(updatedPoints) || updatedPoints < 0) {
          return { status: 'insufficient_points', availablePoints: currentAccount.points }
        }

        if (transaction.effectType === 'account' || transaction.effectType === 'upgrade') {
          saveAccountSettings.run(
            transaction.effectBefore.level,
            transaction.effectBefore.points,
            transaction.effectBefore.nextUpgradeCost,
            profileId,
          )
        } else if (transaction.effectType === 'hero') {
          saveHeroUnlock.run(userId, transaction.effectId, Number(transaction.effectBefore.unlocked))
          saveAccountPoints.run(updatedPoints, profileId)
        } else {
          saveAccountPoints.run(updatedPoints, profileId)
        }

        markPointTransactionReversed.run(transactionId, profileId)
        recordPointTransaction({
          actionType: 'reversal',
          pointsDelta: reversedPoints,
          balanceAfter: updatedPoints,
          description: `Reversed: ${transaction.description}`,
          effectType: transaction.effectType,
          effectId: transaction.effectId,
          effectBefore: transaction.effectAfter,
          effectAfter: transaction.effectBefore,
          reversible: false,
          reversalOfId: transactionId,
        })
        return { status: 'reversed', account: getAccount(), transactionId }
      })(id)
    }

    function setHeroesUnlocked(updates) {
      return db.transaction((records) => {
        const currentHeroes = records.map(({ id }) => selectHero.get(userId, id))
        if (currentHeroes.some((hero) => !hero)) return { status: 'not_found' }
        const pointsSpent = currentHeroes.reduce(
          (total, hero, index) => total + (!hero.unlocked && records[index].unlocked ? HERO_UNLOCK_COST : 0),
          0,
        )
        const profileId = activeProfileId()
        const currentAccount = selectAccount.get(profileId)
        if (currentAccount.points < pointsSpent) {
          return {
            status: 'insufficient_points',
            requiredPoints: pointsSpent,
            availablePoints: currentAccount.points,
          }
        }
        for (const { id, unlocked } of records) {
          saveHeroUnlock.run(userId, id, Number(unlocked))
        }
        if (pointsSpent > 0) saveAccountPoints.run(currentAccount.points - pointsSpent, profileId)
        let pointsBeforeUnlock = currentAccount.points
        for (let index = 0; index < records.length; index += 1) {
          const record = records[index]
          const hero = currentHeroes[index]
          if (hero.unlocked || !record.unlocked) continue
          const pointsAfterUnlock = pointsBeforeUnlock - HERO_UNLOCK_COST
          recordPointTransaction({
            actionType: 'hero_unlock',
            pointsDelta: -HERO_UNLOCK_COST,
            balanceAfter: pointsAfterUnlock,
            description: `Unlocked ${hero.name}`,
            effectType: 'hero',
            effectId: record.id,
            effectBefore: { points: pointsBeforeUnlock, unlocked: false },
            effectAfter: { points: pointsAfterUnlock, unlocked: true },
          })
          pointsBeforeUnlock = pointsAfterUnlock
        }
        const heroes = records.map(({ id }) => {
          const hero = selectHero.get(userId, id)
          return { ...hero, unlocked: Boolean(hero.unlocked) }
        })
        return { status: 'saved', heroes, account: getAccount(), pointsSpent }
      })(updates)
    }

    function setAccount({ level, points, nextUpgradeCost }) {
      return db.transaction(() => {
        const before = accountEffect(getAccount())
        saveAccountSettings.run(level, points, nextUpgradeCost, activeProfileId())
        const after = accountEffect(getAccount())
        const pointsDelta = points - before.points
        if (pointsDelta !== 0) {
          recordPointTransaction({
            actionType: 'manual_adjustment',
            pointsDelta,
            balanceAfter: points,
            description: pointsDelta > 0 ? 'Manually added points' : 'Manually removed points',
            effectType: 'account',
            effectBefore: before,
            effectAfter: after,
          })
        }
        return getAccount()
      })()
    }

    function setGameRewards({ pointsPerWin, pointsPerLoss, averageMatchMinutes }) {
      return db.transaction(() => {
        saveGameRewards.run(pointsPerWin, pointsPerLoss, averageMatchMinutes, activeProfileId())
        return getAccount()
      })()
    }

    function addPoints(amount) {
      return db.transaction((points) => {
        const profileId = activeProfileId()
        const account = selectAccount.get(profileId)
        const updatedPoints = account.points + points
        if (!Number.isSafeInteger(updatedPoints)) return null
        saveAccountPoints.run(updatedPoints, profileId)
        recordPointTransaction({
          actionType: 'points_added',
          pointsDelta: points,
          balanceAfter: updatedPoints,
          description: `Added ${points.toLocaleString()} points`,
          effectType: 'points',
          effectBefore: { points: account.points },
          effectAfter: { points: updatedPoints },
        })
        return getAccount()
      })(amount)
    }

    function upgradeAccount() {
      return db.transaction(() => {
        const profileId = activeProfileId()
        const account = selectAccount.get(profileId)
        if (account.level >= MAX_ACCOUNT_LEVEL) {
          return { status: 'max_level', account: getAccount() }
        }
        const currentAccount = getAccount()
        const cost = currentAccount.nextUpgradeCost
        if (account.points < cost) {
          return {
            status: 'insufficient_points',
            requiredPoints: cost,
            availablePoints: account.points,
          }
        }
        const nextUpgradeCost = account.level + 1 >= MAX_ACCOUNT_LEVEL
          ? null
          : cost + UPGRADE_COST_INCREMENT
        const before = accountEffect(getAccount())
        upgradeAccountRow.run(cost, nextUpgradeCost, profileId)
        const after = accountEffect(getAccount())
        recordPointTransaction({
          actionType: 'upgrade',
          pointsDelta: -cost,
          balanceAfter: after.points,
          description: `Upgraded to level ${after.level}`,
          effectType: 'upgrade',
          effectBefore: before,
          effectAfter: after,
        })
        return { status: 'upgraded', account: getAccount(), cost }
      })()
    }

    return {
      list() {
        return attachHeroes(selectItems.all(userId).map(readItem))
      },
      get(id) {
        const item = readItem(selectItem.get(userId, id))
        return item ? attachHeroes([item])[0] : null
      },
      listHeroes() {
        return selectHeroes.all(userId).map((hero) => ({ ...hero, unlocked: Boolean(hero.unlocked), completed: Boolean(hero.completed) }))
      },
      setHeroUnlocked(id, unlocked) {
        return setHeroesUnlocked([{ id, unlocked }])
      },
      setHeroCompleted(id, completed) {
        return db.transaction(() => {
          if (!selectHero.get(userId, id)) return null
          saveHeroCompletion.run(userId, id, Number(completed))
          const saved = selectHero.get(userId, id)
          return { ...saved, unlocked: Boolean(saved.unlocked), completed: Boolean(saved.completed) }
        })()
      },
      setHeroesUnlocked,
      getAccount,
      setAccount,
      setGameRewards,
      addPoints,
      upgradeAccount,
      listPointTransactions,
      reversePointTransaction,
      setCompletion(id, completed) {
        return db.transaction(() => {
          const previous = readItem(selectItem.get(userId, id))
          if (!previous) return null
          const collectedAt = completed ? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') : null
          upsertCompletion.run(userId, id, Number(completed), collectedAt)
          const item = readItem(selectItem.get(userId, id))
          const profileId = activeProfileId()
          if (profileId && previous.completed !== Boolean(completed)) {
            insertActivity.run(
              profileId,
              completed ? 'marked_collected' : 'marked_incomplete',
              item.id,
              JSON.stringify({
                name: item.name,
                category: item.category,
                completed: Boolean(completed),
                collectedAt: item.collectedAt,
              }),
            )
          }
          return attachHeroes([item])[0]
        })()
      },
      ...features,
    }
  }

  // Shared catalog writes affect every user. They are also added to each user view so catalog routes work.
  const catalogWrites = {
    upsert(items) {
      return db.transaction((records) => applyItems(records))(items)
    },
    loadCatalog(items, heroes) {
      return db.transaction(() => {
        const heroCounts = applyHeroes(heroes)
        const souvenirCounts = applyItems(items)
        for (const item of items) {
          removeHeroLinks.run(item.id)
          for (const heroId of item.sourceData?.mainHeroes ?? []) {
            saveHeroLink.run(item.id, heroId, 'main')
          }
          for (const heroId of item.sourceData?.flexHeroes ?? []) {
            saveHeroLink.run(item.id, heroId, 'flex')
          }
        }
        return { souvenirs: souvenirCounts, heroes: heroCounts }
      })()
    },
  }

  const views = new Map()

  return {
    raw: db,
    // Returns this user's view. Creates the user's default profile on first use.
    forUser(userId) {
      ensureDefaultProfile(userId)
      if (!views.has(userId)) views.set(userId, { ...createUserView(userId), ...catalogWrites })
      return views.get(userId)
    },
    ...catalogWrites,
    close() {
      db.close()
    },
  }
}
