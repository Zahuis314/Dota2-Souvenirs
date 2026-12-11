import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateHeroExclusiveProgress } from '../src/heroExclusiveProgress.ts'

test('hero completion is based on all assigned exclusive souvenirs only', () => {
  const heroes = [
    { id: 'alpha', name: 'Alpha', tier: 'starter', iconUrl: '', unlocked: false },
    { id: 'beta', name: 'Beta', tier: 'starter', iconUrl: '', unlocked: false },
    { id: 'gamma', name: 'Gamma', tier: 'starter', iconUrl: '', unlocked: false },
  ]
  const souvenirs = [
    {
      id: 'alpha-exclusive',
      name: 'Alpha Exclusive',
      poolType: 'hero_exclusive',
      completed: true,
      heroes: [
        { id: 'alpha', name: 'Alpha', tier: 'starter', role: 'main', unlocked: false },
        { id: 'alpha', name: 'Alpha', tier: 'starter', role: 'flex', unlocked: false },
        { id: 'beta', name: 'Beta', tier: 'starter', role: 'main', unlocked: false },
      ],
    },
    {
      id: 'beta-exclusive',
      name: 'Beta Exclusive',
      poolType: 'hero_exclusive',
      completed: false,
      heroes: [
        { id: 'beta', name: 'Beta', tier: 'starter', role: 'main', unlocked: false },
      ],
    },
    {
      id: 'shared',
      name: 'Shared Souvenir',
      poolType: 'shared_main',
      completed: false,
      heroes: [
        { id: 'alpha', name: 'Alpha', tier: 'starter', role: 'main', unlocked: false },
      ],
    },
  ]

  const progress = calculateHeroExclusiveProgress(heroes, souvenirs)

  assert.deepEqual(progress.get('alpha'), { total: 1, completed: 1, isComplete: true })
  assert.deepEqual(progress.get('beta'), { total: 2, completed: 1, isComplete: false })
  assert.deepEqual(progress.get('gamma'), { total: 0, completed: 0, isComplete: false })
})
