export type Hero = {
  id: string
  name: string
  tier: string
  iconUrl: string
  unlocked: boolean
}

export type Account = {
  level: number
  points: number
  nextUpgradeCost: number | null
  maxLevel: number
  heroUnlockCost: number
  pointsPerWin: number
  pointsPerLoss: number
  averageMatchMinutes: number
}

export type PointTransaction = {
  id: number
  createdAt: string
  actionType: 'points_added' | 'manual_adjustment' | 'upgrade' | 'hero_unlock' | 'reversal'
  pointsDelta: number
  balanceAfter: number
  description: string
  effectType: 'points' | 'account' | 'upgrade' | 'hero'
  effectId: string
  effectBefore: Record<string, unknown>
  effectAfter: Record<string, unknown>
  reversed: boolean
  reversible: boolean
  reversalOfId: number | null
}

export type HeroAssignment = {
  id: string
  name: string
  tier: string
  role: 'main' | 'flex'
  unlocked: boolean
}

export type Souvenir = {
  id: string
  name: string
  category: string
  primaryCategory: string
  description: string
  completed: boolean
  collectedAt: string | null
  iconUrl: string
  poolType: string
  tags: string[]
  heroes: HeroAssignment[]
}

export type StatusFilter = 'all' | 'completed' | 'incomplete'
export type AvailabilityFilter = 'all' | 'exclusive' | 'shared'
export type UnlockFilter = 'all' | 'unlocked' | 'locked'
