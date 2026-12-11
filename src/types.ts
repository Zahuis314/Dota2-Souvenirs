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
  iconUrl: string
  poolType: string
  tags: string[]
  heroes: HeroAssignment[]
}

export type StatusFilter = 'all' | 'completed' | 'incomplete'
export type AvailabilityFilter = 'all' | 'exclusive' | 'shared'
export type UnlockFilter = 'all' | 'unlocked' | 'locked'
