import { useEffect, useMemo, useState } from 'react'
import { apiRequest } from './collectionStorage'
import {
  averageSouvenirsPerSession,
  buildRoute,
  compareFormulaWithSimulation,
  defaultStepsPerSession,
  rankHeroes,
  recommendedSouvenirs,
} from './souvenirPath'
import type { PlannerHero, PlannerSouvenir, SessionSample } from './souvenirPath'
import type { Hero, Souvenir } from './types'

// No data source gives the options shown per step, so this default is an assumption the user can change.
const DEFAULT_OPTIONS = 3
const COMPARE_TRIALS = 2000
const COMPARE_SEED = 1

type PathSession = {
  id: string
  startedAt: string
  result: string
  souvenirs: { id: string; name: string }[]
}

function parseWholeNumber(text: string): number | null {
  const value = Number(text)
  return Number.isInteger(value) && value >= 1 ? value : null
}

function formatSessions(value: number) {
  return Number.isFinite(value) ? value.toFixed(1) : 'Not reachable'
}

function formatSessionDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown date' : date.toLocaleDateString()
}

export default function SouvenirPath() {
  const [heroes, setHeroes] = useState<Hero[]>([])
  const [souvenirs, setSouvenirs] = useState<Souvenir[]>([])
  const [sessions, setSessions] = useState<PathSession[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [excludedZeroIds, setExcludedZeroIds] = useState<Set<string>>(() => new Set())
  const [optionsText, setOptionsText] = useState(String(DEFAULT_OPTIONS))
  // null means "use the default from the session average".
  const [stepsText, setStepsText] = useState<string | null>(null)
  const [selectedHeroId, setSelectedHeroId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([
      apiRequest<Souvenir[]>('/api/souvenirs'),
      apiRequest<Hero[]>('/api/heroes'),
      apiRequest<PathSession[]>('/api/sessions'),
    ])
      .then(([nextSouvenirs, nextHeroes, nextSessions]) => {
        if (!active) return
        setSouvenirs(nextSouvenirs)
        setHeroes(nextHeroes)
        setSessions(nextSessions)
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : 'The planner data could not be loaded.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const samples: SessionSample[] = useMemo(
    () => sessions.map((session) => ({ id: session.id, souvenirCount: session.souvenirs.length })),
    [sessions],
  )
  const average = useMemo(() => averageSouvenirsPerSession(samples, excludedZeroIds), [samples, excludedZeroIds])
  const defaultSteps = defaultStepsPerSession(average)

  const parsedOptions = parseWholeNumber(optionsText)
  const options = parsedOptions ?? DEFAULT_OPTIONS
  const parsedSteps = stepsText === null ? null : parseWholeNumber(stepsText)
  const steps = stepsText === null ? defaultSteps : parsedSteps ?? defaultSteps

  const plannerHeroes: PlannerHero[] = useMemo(() => heroes.map((hero) => ({ id: hero.id, name: hero.name })), [heroes])
  const plannerSouvenirs: PlannerSouvenir[] = useMemo(
    () =>
      souvenirs.map((souvenir) => ({
        id: souvenir.id,
        name: souvenir.name,
        completed: souvenir.completed,
        heroIds: souvenir.heroes.map((hero) => hero.id),
      })),
    [souvenirs],
  )

  const ranking = useMemo(
    () => rankHeroes(plannerHeroes, plannerSouvenirs, options, steps),
    [plannerHeroes, plannerSouvenirs, options, steps],
  )
  const route = useMemo(
    () => buildRoute(plannerHeroes, plannerSouvenirs, options, steps),
    [plannerHeroes, plannerSouvenirs, options, steps],
  )
  const zeroSessions = useMemo(() => sessions.filter((session) => session.souvenirs.length === 0), [sessions])

  const selected = ranking.find((item) => item.heroId === selectedHeroId) ?? ranking.find((item) => item.needed > 0) ?? null
  const selectedSouvenirs = useMemo(
    () => (selected ? recommendedSouvenirs(selected.heroId, plannerSouvenirs) : []),
    [selected, plannerSouvenirs],
  )
  const comparison = useMemo(
    () =>
      selected && selected.needed > 0
        ? compareFormulaWithSimulation(selected.pool, selected.needed, options, steps, COMPARE_TRIALS, COMPARE_SEED)
        : null,
    [selected, options, steps],
  )

  const percentFromSimulation = (value: number, simulated: number) =>
    simulated > 0 && Number.isFinite(value)
      ? `${(((value - simulated) / simulated) * 100).toFixed(1)}% vs Monte Carlo`
      : 'n/a'

  const totalRouteSessions = route.length > 0 ? route[route.length - 1].cumulativeSessions : 0

  function toggleZeroSession(id: string) {
    setExcludedZeroIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (loading) {
    return (
      <section className="path-page" aria-labelledby="path-title">
        <p className="eyebrow">SOUVENIR PATH</p>
        <h1 id="path-title">Souvenir path</h1>
        <p>Loading planner data…</p>
      </section>
    )
  }

  if (error) {
    return (
      <section className="path-page" aria-labelledby="path-title">
        <p className="eyebrow">SOUVENIR PATH</p>
        <h1 id="path-title">Souvenir path</h1>
        <p role="alert" className="path-warning">{error}</p>
      </section>
    )
  }

  return (
    <section className="path-page" aria-labelledby="path-title">
      <p className="eyebrow">SOUVENIR PATH</p>
      <h1 id="path-title">Souvenir path</h1>
      <p className="path-intro">Only souvenir completion counts. Points are ignored.</p>

      <div className="path-panel">
        <h2>Planner inputs</h2>
        <div className="path-inputs">
          <label>
            <span>Options per step (M)</span>
            <input
              type="number"
              min={1}
              step={1}
              value={optionsText}
              onChange={(event) => setOptionsText(event.target.value)}
            />
          </label>
          <label>
            <span>Steps per session (S)</span>
            <input
              type="number"
              min={1}
              step={1}
              value={stepsText ?? String(defaultSteps)}
              onChange={(event) => setStepsText(event.target.value)}
            />
          </label>
          <button type="button" onClick={() => setStepsText(null)} disabled={stepsText === null}>
            Use session average
          </button>
        </div>
        {parsedOptions === null && (
          <p className="path-warning">Options per step must be a whole number of 1 or more. Using {DEFAULT_OPTIONS}.</p>
        )}
        <p className="path-note">
          Average souvenirs per session: {average.toFixed(2)} from {samples.length - excludedZeroIds.size} sessions.
          Steps default to the rounded average. Options per step has no source in the data, so 3 is a placeholder.
        </p>

        <h3>0-souvenir sessions</h3>
        {zeroSessions.length === 0 ? (
          <p className="path-note">No sessions with 0 souvenirs.</p>
        ) : (
          <ul className="path-zero-list">
            {zeroSessions.map((session) => (
              <li key={session.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={!excludedZeroIds.has(session.id)}
                    onChange={() => toggleZeroSession(session.id)}
                  />
                  <span>{formatSessionDate(session.startedAt)} · {session.result}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="path-panel">
        <h2>Heroes ranked</h2>
        <p className="path-note">Fewest expected sessions first. Select a hero to see its souvenirs.</p>
        <div className="path-table-wrap">
          <table className="path-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Hero</th>
                <th scope="col">Needed / eligible</th>
                <th scope="col">Expected sessions</th>
              </tr>
            </thead>
            <tbody>
              {ranking.map((item, index) => (
                <tr
                  key={item.heroId}
                  className={selected?.heroId === item.heroId ? 'is-selected' : undefined}
                  onClick={() => setSelectedHeroId(item.heroId)}
                >
                  <td>{index + 1}</td>
                  <td>
                    <button type="button" className="path-hero-button" onClick={() => setSelectedHeroId(item.heroId)}>
                      {item.name}
                    </button>
                  </td>
                  <td>{item.needed} / {item.pool}</td>
                  <td>{item.needed === 0 ? 'Done' : formatSessions(item.expectedSessions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="path-panel">
          <h2>{selected.name}</h2>
          <p className="path-note">
            {selected.needed} needed of {selected.pool} eligible · expected {selected.needed === 0 ? '0' : formatSessions(selected.expectedSessions)} sessions
          </p>
          {selectedSouvenirs.length === 0 ? (
            <p className="path-note">Nothing needed for this hero.</p>
          ) : (
            <ol className="path-souvenir-list">
              {selectedSouvenirs.map((souvenir) => (
                <li key={souvenir.id}>
                  <span>{souvenir.name}</span>
                  <small>{souvenir.heroIds.length} eligible {souvenir.heroIds.length === 1 ? 'hero' : 'heroes'}</small>
                </li>
              ))}
            </ol>
          )}
          {comparison && (
            <div className="path-compare">
              <h3>Formulas vs simulation</h3>
              <table className="path-table">
                <thead>
                  <tr>
                    <th>Linear formula</th>
                    <th>Exact formula</th>
                    <th>Monte Carlo ({COMPARE_TRIALS} runs)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{formatSessions(comparison.linear)} sessions</td>
                    <td>{formatSessions(comparison.exact)} sessions</td>
                    <td>{formatSessions(comparison.simulated)} sessions</td>
                  </tr>
                  <tr>
                    <td>{percentFromSimulation(comparison.linear, comparison.simulated)}</td>
                    <td>{percentFromSimulation(comparison.exact, comparison.simulated)}</td>
                    <td>baseline</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="path-panel">
        <h2>Full route</h2>
        {route.length === 0 ? (
          <p className="path-note">Every souvenir is already collected.</p>
        ) : (
          <>
            <p className="path-note">Total expected sessions: {formatSessions(totalRouteSessions)}</p>
            <ol className="path-route">
              {route.map((step) => (
                <li key={step.heroId}>
                  <span>{step.name}</span>
                  <small>
                    {step.needed} needed · {formatSessions(step.expectedSessions)} sessions · running total {formatSessions(step.cumulativeSessions)}
                  </small>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </section>
  )
}
