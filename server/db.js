import Database from 'better-sqlite3'
import { createFeatureDatabase, initializeFeatureSchema } from './features.js'

const MAX_ACCOUNT_LEVEL = 80
const INITIAL_ACCOUNT_LEVEL = 34
const INITIAL_POINTS = 1
const INITIAL_UPGRADE_COST = 88
const UPGRADE_COST_INCREMENT = 2
const HERO_UNLOCK_COST = 100

export function createDatabase(filename) {
  const db = new Database(filename)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS souvenirs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      collected_at TEXT,
      source_data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `)
  const souvenirColumns = new Set(db.pragma('table_info(souvenirs)').map((column) => column.name))
  if (!souvenirColumns.has('source_data')) {
    db.exec("ALTER TABLE souvenirs ADD COLUMN source_data TEXT NOT NULL DEFAULT '{}'")
  }
  if (!souvenirColumns.has('collected_at')) {
    db.exec('ALTER TABLE souvenirs ADD COLUMN collected_at TEXT')
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS heroes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tier TEXT NOT NULL DEFAULT '',
      icon_url TEXT NOT NULL DEFAULT '',
      unlocked INTEGER NOT NULL DEFAULT 0 CHECK (unlocked IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS souvenir_heroes (
      souvenir_id TEXT NOT NULL REFERENCES souvenirs(id) ON DELETE CASCADE,
      hero_id TEXT NOT NULL REFERENCES heroes(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('main', 'flex')),
      PRIMARY KEY (souvenir_id, hero_id, role)
    );
    CREATE INDEX IF NOT EXISTS souvenir_heroes_by_hero ON souvenir_heroes(hero_id);
    CREATE TABLE IF NOT EXISTS account_point_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT NOT NULL DEFAULT 'default' REFERENCES profiles(id) ON DELETE CASCADE,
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
    CREATE INDEX IF NOT EXISTS account_point_transactions_created
      ON account_point_transactions(created_at DESC, id DESC);
  `)
  const heroColumns = new Set(db.pragma('table_info(heroes)').map((column) => column.name))
  if (!heroColumns.has('icon_url')) {
    db.exec("ALTER TABLE heroes ADD COLUMN icon_url TEXT NOT NULL DEFAULT ''")
  }
  if (!heroColumns.has('unlocked')) {
    db.exec('ALTER TABLE heroes ADD COLUMN unlocked INTEGER NOT NULL DEFAULT 0 CHECK (unlocked IN (0, 1))')
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      level INTEGER NOT NULL CHECK (level BETWEEN 0 AND ${MAX_ACCOUNT_LEVEL}),
      points INTEGER NOT NULL CHECK (points >= 0),
      next_upgrade_cost INTEGER,
      points_per_win INTEGER NOT NULL DEFAULT 0 CHECK (points_per_win >= 0),
      points_per_loss INTEGER NOT NULL DEFAULT 0 CHECK (points_per_loss >= 0),
      average_match_minutes REAL NOT NULL DEFAULT 40 CHECK (average_match_minutes > 0)
    );
    INSERT OR IGNORE INTO account_state (id, level, points)
    VALUES (1, ${INITIAL_ACCOUNT_LEVEL}, ${INITIAL_POINTS});
  `)
  const accountColumns = new Set(db.pragma('table_info(account_state)').map((column) => column.name))
  if (!accountColumns.has('next_upgrade_cost')) {
    db.exec('ALTER TABLE account_state ADD COLUMN next_upgrade_cost INTEGER')
  }
  if (!accountColumns.has('points_per_win')) {
    db.exec('ALTER TABLE account_state ADD COLUMN points_per_win INTEGER NOT NULL DEFAULT 0 CHECK (points_per_win >= 0)')
  }
  if (!accountColumns.has('points_per_loss')) {
    db.exec('ALTER TABLE account_state ADD COLUMN points_per_loss INTEGER NOT NULL DEFAULT 0 CHECK (points_per_loss >= 0)')
  }
  if (!accountColumns.has('average_match_minutes')) {
    db.exec('ALTER TABLE account_state ADD COLUMN average_match_minutes REAL NOT NULL DEFAULT 40 CHECK (average_match_minutes > 0)')
  }
  initializeFeatureSchema(db)
  const transactionColumns = new Set(db.pragma('table_info(account_point_transactions)').map((column) => column.name))
  if (!transactionColumns.has('profile_id')) {
    db.exec("ALTER TABLE account_point_transactions ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'default'")
  }
  const features = createFeatureDatabase(db)

  const backfillCompletionHistory = db.transaction(() => {
    const completedItems = db.prepare(`
      SELECT id, name, category, collected_at AS collectedAt, updated_at AS updatedAt
      FROM souvenirs
      WHERE completed = 1
      ORDER BY id
    `).all()
    const completionTimes = completedItems
      .map((item) => item.collectedAt)
      .filter((value) => typeof value === 'string' && !Number.isNaN(Date.parse(value)))
    const earliestCompletionTime = completionTimes.reduce((earliest, value) =>
      earliest === null || Date.parse(value) < Date.parse(earliest) ? value : earliest, null)
    const activeProfileId = db.prepare(
      'SELECT active_profile_id AS activeProfileId FROM app_state WHERE id = 1',
    ).get()?.activeProfileId
    const updateCollectedAt = db.prepare(
      'UPDATE souvenirs SET collected_at = ? WHERE id = ? AND collected_at IS NULL',
    )
    const hasCollectedHistory = db.prepare(`
      SELECT 1 FROM activity_history
      WHERE entity_type = 'souvenir_completion' AND entity_id = ? AND action = 'marked_collected'
      LIMIT 1
    `)
    const insertHistory = db.prepare(`
      INSERT INTO activity_history (profile_id, action, entity_type, entity_id, details, created_at)
      VALUES (?, 'marked_collected', 'souvenir_completion', ?, ?, ?)
    `)

    for (const item of completedItems) {
      let collectedAt = item.collectedAt
      if (!collectedAt) {
        collectedAt = earliestCompletionTime &&
          Date.parse(earliestCompletionTime) < Date.parse(item.updatedAt)
          ? earliestCompletionTime
          : item.updatedAt
        updateCollectedAt.run(collectedAt, item.id)
      }
      if (activeProfileId && !hasCollectedHistory.get(item.id)) {
        insertHistory.run(activeProfileId, item.id, JSON.stringify({
          name: item.name,
          category: item.category,
          completed: true,
          collectedAt,
        }), collectedAt)
      }
    }
  })
  backfillCompletionHistory()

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
  const selectAll = db.prepare(`
    SELECT id, name, category, description, completed, collected_at, source_data
    FROM souvenirs
    ORDER BY name COLLATE NOCASE, id
  `)
  const selectOne = db.prepare(`
    SELECT id, name, category, description, completed, collected_at, source_data
    FROM souvenirs
    WHERE id = ?
  `)
  const selectHeroLinks = db.prepare(`
    SELECT sh.souvenir_id, h.id, h.name, h.tier, h.unlocked, sh.role
    FROM souvenir_heroes sh
    JOIN heroes h ON h.id = sh.hero_id
    ORDER BY h.name COLLATE NOCASE, sh.role
  `)
  const selectHero = db.prepare(`
    SELECT id, name, tier, icon_url AS iconUrl, unlocked
    FROM heroes
    WHERE id = ?
  `)
  const saveHeroUnlock = db.prepare('UPDATE heroes SET unlocked = ? WHERE id = ?')
  const activeProfileId = () => db.prepare(`
    SELECT active_profile_id AS activeProfileId FROM app_state WHERE id = 1
  `).get()?.activeProfileId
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
  const existingItem = db.prepare('SELECT 1 FROM souvenirs WHERE id = ?')
  const saveItem = db.prepare(`
    INSERT INTO souvenirs (id, name, category, description, completed, source_data)
    VALUES (@id, @name, @category, @description, @completed, @sourceData)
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
        completed: Number(item.completed),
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
    const result = insertPointTransaction.run(
      activeProfileId(),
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
    return readPointTransaction(selectPointTransaction.get(result.lastInsertRowid, activeProfileId()))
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
        const hero = selectHero.get(transaction.effectId)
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
        saveHeroUnlock.run(Number(transaction.effectBefore.unlocked), transaction.effectId)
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
      const currentHeroes = records.map(({ id }) => selectHero.get(id))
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
        saveHeroUnlock.run(Number(unlocked), id)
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
        const hero = selectHero.get(id)
        return { ...hero, unlocked: Boolean(hero.unlocked) }
      })
      return { status: 'saved', heroes, account: getAccount(), pointsSpent }
    })(updates)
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
      const account = selectAccount.get(activeProfileId())
      const updatedPoints = account.points + points
      if (!Number.isSafeInteger(updatedPoints)) return null
      saveAccountPoints.run(updatedPoints, activeProfileId())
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
      const account = selectAccount.get(activeProfileId())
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
      upgradeAccountRow.run(cost, nextUpgradeCost, activeProfileId())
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

  function attachHeroes(items) {
    if (items.length === 0) return items
    const heroMap = new Map(items.map((item) => [item.id, []]))
    for (const hero of selectHeroLinks.all()) {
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

  return {
    list() {
      return attachHeroes(selectAll.all().map(readItem))
    },
    get(id) {
      const item = readItem(selectOne.get(id))
      return item ? attachHeroes([item])[0] : null
    },
    listHeroes() {
      return db
        .prepare('SELECT id, name, tier, icon_url AS iconUrl, unlocked FROM heroes ORDER BY name COLLATE NOCASE, id')
        .all()
        .map((hero) => ({ ...hero, unlocked: Boolean(hero.unlocked) }))
    },
    setHeroUnlocked(id, unlocked) {
      return setHeroesUnlocked([{ id, unlocked }])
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
      const previous = readItem(selectOne.get(id))
      if (!previous) return null
      const result = db
        .prepare(`
          UPDATE souvenirs
          SET
            completed = ?,
            collected_at = CASE
              WHEN ? = 1 THEN COALESCE(collected_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
              ELSE NULL
            END,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `)
        .run(Number(completed), Number(completed), id)
      const item = result.changes ? readItem(selectOne.get(id)) : null
      if (item && previous.completed !== completed) {
        const activeProfile = db.prepare(
          'SELECT active_profile_id AS activeProfileId FROM app_state WHERE id = 1',
        ).get()
        if (activeProfile?.activeProfileId) {
          db.prepare(`
            INSERT INTO activity_history (profile_id, action, entity_type, entity_id, details)
            VALUES (?, ?, 'souvenir_completion', ?, ?)
          `).run(
            activeProfile.activeProfileId,
            completed ? 'marked_collected' : 'marked_incomplete',
            item.id,
            JSON.stringify({
              name: item.name,
              category: item.category,
              completed,
              collectedAt: item.collectedAt,
            }),
          )
        }
      }
      return item ? attachHeroes([item])[0] : null
    },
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
    ...features,
    close() {
      db.close()
    },
  }
}
