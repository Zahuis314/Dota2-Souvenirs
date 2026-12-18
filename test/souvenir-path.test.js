import assert from 'node:assert/strict'
import test from 'node:test'
import {
  averageSouvenirsPerSession,
  buildRoute,
  chanceOfNeededInOptions,
  compareFormulaWithSimulation,
  defaultStepsPerSession,
  exactSessionsToFinish,
  expectedSessionsToFinish,
  rankHeroes,
  recommendedSouvenirs,
  simulateSessionsToFinish,
} from '../src/souvenirPath.ts'

test('averageSouvenirsPerSession skips only excluded zero-souvenir sessions', () => {
  const sessions = [
    { id: 'a', souvenirCount: 2 },
    { id: 'b', souvenirCount: 0 },
    { id: 'c', souvenirCount: 4 },
    { id: 'd', souvenirCount: 0 },
  ]
  assert.equal(averageSouvenirsPerSession(sessions, new Set()), 1.5)
  assert.equal(averageSouvenirsPerSession(sessions, new Set(['b'])), 2)
  assert.equal(averageSouvenirsPerSession(sessions, new Set(['b', 'd'])), 3)
  assert.equal(averageSouvenirsPerSession([], new Set()), 0)
})

test('defaultStepsPerSession rounds the average and never goes below one', () => {
  assert.equal(defaultStepsPerSession(0), 1)
  assert.equal(defaultStepsPerSession(1.4), 1)
  assert.equal(defaultStepsPerSession(2.6), 3)
})

test('chanceOfNeededInOptions matches a hand-computed case', () => {
  // Pool 4, 1 needed, 2 options: P(needed shown) = 1 - (3/4)(2/3) = 1/2
  assert.ok(Math.abs(chanceOfNeededInOptions(4, 1, 2) - 0.5) < 1e-12)
  // Pool 5, 2 needed, 4 options: only one unneeded item exists, so at least one needed is certain.
  assert.equal(chanceOfNeededInOptions(5, 2, 4), 1)
  assert.equal(chanceOfNeededInOptions(5, 0, 3), 0)
})

test('expectedSessionsToFinish for a single needed item equals 1 / per-session chance', () => {
  const pool = 6
  const options = 2
  const steps = 3
  const perSession = steps * chanceOfNeededInOptions(pool, 1, options)
  assert.ok(Math.abs(expectedSessionsToFinish(pool, 1, options, steps) - 1 / perSession) < 1e-12)
  assert.equal(expectedSessionsToFinish(pool, 0, options, steps), 0)
})

test('simulation agrees with a deterministic single-item case', () => {
  // One needed in a pool of 3, showing all 3 options each step: the first step always hits.
  assert.equal(simulateSessionsToFinish(3, 1, 3, 1, 200, 7), 1)
})

test('simulation is reproducible for the same seed', () => {
  const a = simulateSessionsToFinish(20, 5, 3, 2, 500, 42)
  const b = simulateSessionsToFinish(20, 5, 3, 2, 500, 42)
  assert.equal(a, b)
})

test('formula and simulation are close for a moderate case', () => {
  const { linear, simulated } = compareFormulaWithSimulation(12, 4, 3, 2, 4000, 9)
  assert.ok(Number.isFinite(linear) && linear > 0)
  assert.ok(Math.abs(simulated - linear) / linear < 0.15, `linear ${linear} vs simulated ${simulated}`)
})

test('impossible inputs return Infinity', () => {
  assert.equal(expectedSessionsToFinish(5, 2, 0, 3), Infinity)
  assert.equal(simulateSessionsToFinish(5, 2, 3, 0, 10, 1), Infinity)
})

const heroes = [
  { id: 'h1', name: 'Alpha' },
  { id: 'h2', name: 'Beta' },
]
const souvenirs = [
  { id: 's1', name: 'One', completed: false, heroIds: ['h1'] },
  { id: 's2', name: 'Two', completed: false, heroIds: ['h1', 'h2'] },
  { id: 's3', name: 'Three', completed: true, heroIds: ['h2'] },
  { id: 's4', name: 'Four', completed: false, heroIds: ['h2'] },
]

test('rankHeroes orders heroes by expected sessions and skips completed souvenirs', () => {
  const ranked = rankHeroes(heroes, souvenirs, 2, 2)
  assert.equal(ranked[0].heroId, 'h1')
  assert.equal(ranked[0].needed, 2)
  assert.equal(ranked[1].needed, 2)
})

test('recommendedSouvenirs puts the rarest needed souvenirs first', () => {
  const ordered = recommendedSouvenirs('h1', souvenirs).map((souvenir) => souvenir.id)
  assert.deepEqual(ordered, ['s1', 's2'])
})

test('buildRoute never repeats a souvenir and accumulates sessions', () => {
  const route = buildRoute(heroes, souvenirs, 2, 2)
  const seen = new Set()
  for (const step of route) {
    for (const id of step.neededIds) {
      assert.ok(!seen.has(id), `souvenir ${id} planned twice`)
      seen.add(id)
    }
  }
  assert.deepEqual([...seen].sort(), ['s1', 's2', 's4'])
  let running = 0
  for (const step of route) {
    running += step.expectedSessions
    assert.ok(Math.abs(step.cumulativeSessions - running) < 1e-9)
  }
})

test('exact formula equals the linear formula when there is one step per session', () => {
  assert.ok(Math.abs(exactSessionsToFinish(10, 4, 3, 1) - expectedSessionsToFinish(10, 4, 3, 1)) < 1e-9)
  assert.ok(Math.abs(exactSessionsToFinish(31, 10, 3, 1) - expectedSessionsToFinish(31, 10, 3, 1)) < 1e-9)
})

test('exact formula matches the simulation across step counts', () => {
  for (const [pool, needed, options, steps] of [[10, 4, 3, 3], [31, 10, 3, 6], [31, 20, 3, 10], [20, 8, 3, 12]]) {
    const exact = exactSessionsToFinish(pool, needed, options, steps)
    const simulated = simulateSessionsToFinish(pool, needed, options, steps, 20000, 7)
    assert.ok(Math.abs(simulated - exact) / exact < 0.03, `${pool}/${needed}/${options}/${steps}: exact ${exact} vs simulated ${simulated}`)
  }
})

test('exact formula handles impossible and finished inputs', () => {
  assert.equal(exactSessionsToFinish(10, 0, 3, 3), 0)
  assert.equal(exactSessionsToFinish(10, 11, 3, 3), Infinity)
  assert.equal(exactSessionsToFinish(10, 4, 3, 0), Infinity)
})
