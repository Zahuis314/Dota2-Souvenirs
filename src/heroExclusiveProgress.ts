import type { Hero, Souvenir } from './types'

export type HeroExclusiveProgress = {
  total: number
  completed: number
  isComplete: boolean
}

export function calculateHeroExclusiveProgress(
  heroes: readonly Hero[],
  souvenirs: readonly Souvenir[],
) {
  const progress = new Map<string, HeroExclusiveProgress>(
    heroes.map((hero) => [hero.id, { total: 0, completed: 0, isComplete: false }]),
  )

  for (const souvenir of souvenirs) {
    if (souvenir.poolType !== 'hero_exclusive') continue
    const heroIds = new Set(souvenir.heroes.map((hero) => hero.id))
    for (const heroId of heroIds) {
      const heroProgress = progress.get(heroId)
      if (!heroProgress) continue
      heroProgress.total += 1
      if (souvenir.completed) heroProgress.completed += 1
    }
  }

  for (const heroProgress of progress.values()) {
    heroProgress.isComplete =
      heroProgress.total > 0 && heroProgress.completed === heroProgress.total
  }

  return progress
}
