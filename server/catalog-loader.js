import { parseImport } from './catalog.js'

function readHeroes(records) {
  const seenIds = new Set()
  return records.map((hero, index) => {
    if (typeof hero !== 'object' || hero === null || Array.isArray(hero)) {
      throw new Error(`Hero record ${index + 1} must be an object.`)
    }
    const id = typeof hero.id === 'string' ? hero.id.trim() : ''
    const name = typeof hero.name === 'string' ? hero.name.trim() : ''
    const tier = typeof hero.tier === 'string' ? hero.tier.trim() : ''
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(id)) {
      throw new Error(`Hero record ${index + 1} has an invalid id.`)
    }
    if (!name || name.length > 200) {
      throw new Error(`Hero "${id}" must have a name of at most 200 characters.`)
    }
    if (tier.length > 120) throw new Error(`Hero "${id}" has an invalid tier.`)
    if (seenIds.has(id)) throw new Error(`Hero id "${id}" appears more than once.`)
    seenIds.add(id)
    return { id, name, tier }
  })
}

function readHeroIcons(records) {
  if (!Array.isArray(records)) throw new Error('heroes-detail.json must contain a heroes array.')
  const icons = new Map()
  records.forEach((hero, index) => {
    if (typeof hero !== 'object' || hero === null || Array.isArray(hero)) {
      throw new Error(`Hero detail record ${index + 1} must be an object.`)
    }
    const id = typeof hero.id === 'string' ? hero.id.trim() : ''
    const iconUrl = typeof hero.iconUrl === 'string' ? hero.iconUrl.trim() : ''
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(id)) {
      throw new Error(`Hero detail record ${index + 1} has an invalid id.`)
    }
    if (!iconUrl || iconUrl.length > 2000) {
      throw new Error(`Hero "${id}" must have an icon URL of at most 2000 characters.`)
    }
    if (icons.has(id)) throw new Error(`Hero detail id "${id}" appears more than once.`)
    icons.set(id, iconUrl)
  })
  return icons
}

// Validates the parsed v2 catalog files and returns the raw record arrays.
export function readV2Sources(souvenirsData, heroDetailsData) {
  if (typeof souvenirsData !== 'object' || souvenirsData === null || Array.isArray(souvenirsData)) {
    throw new Error('souvenirs.json must contain a JSON object.')
  }
  if (!Array.isArray(souvenirsData.items)) throw new Error('souvenirs.json must contain an items array.')
  if (!Array.isArray(souvenirsData.heroes)) throw new Error('souvenirs.json must contain a heroes array.')
  if (typeof heroDetailsData !== 'object' || heroDetailsData === null || Array.isArray(heroDetailsData)) {
    throw new Error('heroes-detail.json must contain a JSON object.')
  }
  if (!Array.isArray(heroDetailsData.heroes)) throw new Error('heroes-detail.json must contain a heroes array.')
  return {
    rawItems: souvenirsData.items,
    rawHeroes: souvenirsData.heroes,
    rawHeroDetails: heroDetailsData.heroes,
  }
}

// Validates raw souvenir and hero records and writes them to the catalog.
export function loadCatalogRecords({ rawItems, rawHeroes, rawHeroDetails, fileCount }, database) {
  if (rawHeroes.length === 0) throw new Error('No hero records were found in the data files.')

  const heroes = readHeroes(rawHeroes)
  const parsed = parseImport(JSON.stringify(rawItems), 'json')
  if (parsed.errors.length > 0) {
    const details = parsed.errors.slice(0, 5).map((issue) => `record ${issue.row}: ${issue.message}`).join('; ')
    throw new Error(`Invalid souvenir data: ${details}`)
  }
  if (parsed.items.length === 0) throw new Error('No souvenir records were found in the data files.')

  const heroIds = new Set(heroes.map((hero) => hero.id))
  for (const item of parsed.items) {
    const linkedHeroIds = [
      ...(item.sourceData.mainHeroes ?? []),
      ...(item.sourceData.flexHeroes ?? []),
      ...(item.sourceData.onlyHero ? [item.sourceData.onlyHero] : []),
    ]
    for (const heroId of linkedHeroIds) {
      if (!heroIds.has(heroId)) {
        throw new Error(`Souvenir "${item.name}" references unknown hero "${heroId}".`)
      }
    }
  }

  const heroIcons = rawHeroDetails ? readHeroIcons(rawHeroDetails) : new Map()
  for (const item of parsed.items) {
    const heroId = item.sourceData.onlyHero
    const iconUrl = item.sourceData.heroIconUrl
    if (heroId && iconUrl) {
      const previousIcon = rawHeroDetails ? null : heroIcons.get(heroId)
      if (previousIcon && previousIcon !== iconUrl) {
        throw new Error(`Hero "${heroId}" has conflicting icon URLs in the souvenir data.`)
      }
      if (!rawHeroDetails) heroIcons.set(heroId, iconUrl)
    }
  }
  const heroesWithIcons = heroes.map((hero) => {
    const iconUrl = heroIcons.get(hero.id)
    if (!iconUrl) throw new Error(`No hero icon was found for "${hero.name}".`)
    return { ...hero, iconUrl }
  })

  const counts = database.loadCatalog(parsed.items, heroesWithIcons)
  return {
    files: fileCount,
    souvenirCount: parsed.items.length,
    heroCount: heroes.length,
    ...counts,
  }
}
