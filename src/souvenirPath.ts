export type PlannerHero = {
  id: string
  name: string
}

export type PlannerSouvenir = {
  id: string
  name: string
  completed: boolean
  heroIds: string[]
}

export type SessionSample = {
  id: string
  souvenirCount: number
}

export type HeroPool = {
  heroId: string
  name: string
  pool: number
  needed: number
  neededIds: string[]
  expectedSessions: number
}

export type RouteStep = HeroPool & {
  cumulativeSessions: number
}

export type FormulaComparison = {
  linear: number
  exact: number
  simulated: number
}

// Average souvenirs per session. Sessions with 0 souvenirs are skipped when their id is excluded.
export function averageSouvenirsPerSession(sessions: SessionSample[], excludedZeroIds: ReadonlySet<string>): number {
  let total = 0
  let count = 0
  for (const session of sessions) {
    if (session.souvenirCount === 0 && excludedZeroIds.has(session.id)) continue
    total += session.souvenirCount
    count += 1
  }
  return count === 0 ? 0 : total / count
}

// Default steps per session: the rounded average, never below 1.
export function defaultStepsPerSession(average: number): number {
  return Math.max(1, Math.round(average))
}

// Probability that at least one needed souvenir appears among `options` distinct options drawn from a pool.
export function chanceOfNeededInOptions(pool: number, needed: number, options: number): number {
  const n = pool
  const f = Math.min(needed, n)
  const m = Math.min(options, n)
  if (f <= 0 || m <= 0) return 0
  let noneNeeded = 1
  for (let i = 0; i < m; i++) {
    const unneeded = n - f - i
    if (unneeded <= 0) return 1
    noneNeeded *= unneeded / (n - i)
  }
  return 1 - noneNeeded
}

// Expected sessions to collect all needed souvenirs of one hero, using per-step chances.
export function expectedSessionsToFinish(pool: number, needed: number, options: number, steps: number): number {
  if (needed <= 0) return 0
  if (steps <= 0 || options <= 0) return Infinity
  let sessions = 0
  for (let remaining = 1; remaining <= needed; remaining++) {
    const perSession = steps * chanceOfNeededInOptions(pool, remaining, options)
    if (perSession <= 0) return Infinity
    sessions += 1 / perSession
  }
  return sessions
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0
  let result = 1
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i
  return result
}

// Exact chance of each collection count (index = souvenirs collected) in one session.
// Same rules as the simulation: each step shows `options` unseen souvenirs (drawn without replacement),
// and collects one needed souvenir if any shown is needed. Shown souvenirs are not shown again this session.
function sessionOutcomes(pool: number, needed: number, options: number, steps: number): number[] {
  const outcomes = new Array<number>(needed + 1).fill(0)
  type State = { unseen: number; neededUnseen: number; collected: number; p: number }
  let states = new Map<string, State>([[`${pool}:${needed}:0`, { unseen: pool, neededUnseen: needed, collected: 0, p: 1 }]])
  for (let step = 0; step < steps; step++) {
    const next = new Map<string, State>()
    for (const state of states.values()) {
      if (state.collected >= needed || state.unseen <= 0) {
        outcomes[state.collected] += state.p
        continue
      }
      const shown = Math.min(options, state.unseen)
      const total = choose(state.unseen, shown)
      for (let t = 0; t <= Math.min(shown, state.neededUnseen); t++) {
        const p = (state.p * choose(state.neededUnseen, t) * choose(state.unseen - state.neededUnseen, shown - t)) / total
        if (p <= 0) continue
        const collected = state.collected + (t > 0 ? 1 : 0)
        const unseen = state.unseen - shown
        const neededUnseen = state.neededUnseen - t
        const key = `${unseen}:${neededUnseen}:${collected}`
        const existing = next.get(key)
        if (existing) existing.p += p
        else next.set(key, { unseen, neededUnseen, collected, p })
      }
    }
    states = next
  }
  for (const state of states.values()) outcomes[state.collected] += state.p
  return outcomes
}

// Exact expected sessions to collect all needed souvenirs, matching the simulation's rules.
// E[r] = (1 + sum over j>=1 of P(j collected) * E[r - j]) / (1 - P(0)), where P is per session.
export function exactSessionsToFinish(pool: number, needed: number, options: number, steps: number): number {
  if (needed <= 0) return 0
  if (steps <= 0 || options <= 0 || pool <= 0 || needed > pool) return Infinity
  const expected = [0]
  for (let remaining = 1; remaining <= needed; remaining++) {
    const outcomes = sessionOutcomes(pool, remaining, options, steps)
    const stay = 1 - outcomes[0]
    if (stay <= 0) return Infinity
    let numerator = 1
    for (let j = 1; j <= remaining; j++) numerator += outcomes[j] * expected[remaining - j]
    expected[remaining] = numerator / stay
  }
  return expected[needed]
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Monte Carlo mean of sessions to collect all needed souvenirs.
// Each session resets the pool. Within a session an option is never shown twice.
// Each step shows `options` unseen souvenirs; if any is still needed, one needed souvenir is collected.
export function simulateSessionsToFinish(
  pool: number,
  needed: number,
  options: number,
  steps: number,
  trials: number,
  seed: number,
): number {
  if (needed <= 0) return 0
  if (steps <= 0 || options <= 0 || pool <= 0 || needed > pool) return Infinity
  const random = mulberry32(seed)
  let totalSessions = 0
  for (let trial = 0; trial < trials; trial++) {
    let remainingNeeded = needed
    let sessions = 0
    while (remainingNeeded > 0) {
      sessions += 1
      let unseen = pool
      let neededUnseen = remainingNeeded
      for (let step = 0; step < steps && unseen > 0 && remainingNeeded > 0; step++) {
        const shown = Math.min(options, unseen)
        let hits = 0
        for (let j = 0; j < shown; j++) {
          const isNeeded = random() * unseen < neededUnseen
          unseen -= 1
          if (isNeeded) {
            neededUnseen -= 1
            hits += 1
          }
        }
        if (hits > 0) remainingNeeded -= 1
      }
    }
    totalSessions += sessions
  }
  return totalSessions / trials
}

export function compareFormulaWithSimulation(
  pool: number,
  needed: number,
  options: number,
  steps: number,
  trials = 2000,
  seed = 1,
): FormulaComparison {
  return {
    linear: expectedSessionsToFinish(pool, needed, options, steps),
    exact: exactSessionsToFinish(pool, needed, options, steps),
    simulated: simulateSessionsToFinish(pool, needed, options, steps, trials, seed),
  }
}

// Per-hero pool and needed counts. `taken` marks souvenirs already planned by earlier route steps.
export function buildHeroPools(
  heroes: PlannerHero[],
  souvenirs: PlannerSouvenir[],
  options: number,
  steps: number,
  taken: ReadonlySet<string> = new Set(),
): HeroPool[] {
  return heroes.map((hero) => {
    const pool = souvenirs.filter((souvenir) => souvenir.heroIds.includes(hero.id))
    const neededIds = pool
      .filter((souvenir) => !souvenir.completed && !taken.has(souvenir.id))
      .map((souvenir) => souvenir.id)
    return {
      heroId: hero.id,
      name: hero.name,
      pool: pool.length,
      needed: neededIds.length,
      neededIds,
      expectedSessions: expectedSessionsToFinish(pool.length, neededIds.length, options, steps),
    }
  })
}

// Heroes ordered by expected sessions (cheapest first); heroes with nothing needed go last.
export function rankHeroes(heroes: PlannerHero[], souvenirs: PlannerSouvenir[], options: number, steps: number): HeroPool[] {
  return buildHeroPools(heroes, souvenirs, options, steps).sort(
    (a, b) =>
      Number(a.needed === 0) - Number(b.needed === 0) ||
      a.expectedSessions - b.expectedSessions ||
      b.needed - a.needed ||
      a.name.localeCompare(b.name),
  )
}

// Needed souvenirs for one hero, rarest first (fewest eligible heroes), then by id.
export function recommendedSouvenirs(heroId: string, souvenirs: PlannerSouvenir[]): PlannerSouvenir[] {
  return souvenirs
    .filter((souvenir) => !souvenir.completed && souvenir.heroIds.includes(heroId))
    .sort((a, b) => a.heroIds.length - b.heroIds.length || a.id.localeCompare(b.id))
}

// Greedy route: repeatedly take the hero with the fewest expected sessions left, then mark its souvenirs taken.
export function buildRoute(
  heroes: PlannerHero[],
  souvenirs: PlannerSouvenir[],
  options: number,
  steps: number,
): RouteStep[] {
  const route: RouteStep[] = []
  const taken = new Set<string>()
  let remaining = heroes
  let cumulative = 0
  for (;;) {
    const pools = buildHeroPools(remaining, souvenirs, options, steps, taken).filter((pool) => pool.needed > 0)
    if (pools.length === 0) break
    pools.sort((a, b) => a.expectedSessions - b.expectedSessions || a.name.localeCompare(b.name))
    const best = pools[0]
    cumulative += best.expectedSessions
    route.push({ ...best, cumulativeSessions: cumulative })
    for (const id of best.neededIds) taken.add(id)
    remaining = remaining.filter((hero) => hero.id !== best.heroId)
  }
  return route
}
