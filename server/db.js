import Database from 'better-sqlite3'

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
      source_data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `)
  const souvenirColumns = new Set(db.pragma('table_info(souvenirs)').map((column) => column.name))
  if (!souvenirColumns.has('source_data')) {
    db.exec("ALTER TABLE souvenirs ADD COLUMN source_data TEXT NOT NULL DEFAULT '{}'")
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
  `)
  const heroColumns = new Set(db.pragma('table_info(heroes)').map((column) => column.name))
  if (!heroColumns.has('icon_url')) {
    db.exec("ALTER TABLE heroes ADD COLUMN icon_url TEXT NOT NULL DEFAULT ''")
  }
  if (!heroColumns.has('unlocked')) {
    db.exec('ALTER TABLE heroes ADD COLUMN unlocked INTEGER NOT NULL DEFAULT 0 CHECK (unlocked IN (0, 1))')
  }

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
      iconUrl: typeof sourceData.iconUrl === 'string' ? sourceData.iconUrl : '',
      poolType: typeof sourceData.poolType === 'string' ? sourceData.poolType : '',
      tags: Array.isArray(sourceData.tags) ? sourceData.tags : [],
    }
  }
  const selectAll = db.prepare(`
    SELECT id, name, category, description, completed, source_data
    FROM souvenirs
    ORDER BY name COLLATE NOCASE, id
  `)
  const selectOne = db.prepare(`
    SELECT id, name, category, description, completed, source_data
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

  function setHeroesUnlocked(updates) {
    return db.transaction((records) => {
      if (records.some(({ id }) => !selectHero.get(id))) return null
      for (const { id, unlocked } of records) {
        saveHeroUnlock.run(Number(unlocked), id)
      }
      return records.map(({ id }) => {
        const hero = selectHero.get(id)
        return { ...hero, unlocked: Boolean(hero.unlocked) }
      })
    })(updates)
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
      return setHeroesUnlocked([{ id, unlocked }])?.[0] ?? null
    },
    setHeroesUnlocked,
    setCompletion(id, completed) {
      const result = db
        .prepare('UPDATE souvenirs SET completed = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(Number(completed), id)
      const item = result.changes ? readItem(selectOne.get(id)) : null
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
    close() {
      db.close()
    },
  }
}
