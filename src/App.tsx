import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import './App.css'
import type { AvailabilityFilter, Hero, Souvenir, StatusFilter, UnlockFilter } from './types'

type ImportIssue = { row: number; message: string }
type ImportResult = {
  created: number
  updated: number
  total: number
  errors: ImportIssue[]
}
type FilterDimension = 'status' | 'availability' | 'unlock' | 'hero' | 'tags'
type SouvenirFilters = {
  query: string
  statusFilter: StatusFilter
  availabilityFilter: AvailabilityFilter
  unlockFilter: UnlockFilter
  selectedHero: string | null
  selectedTags: string[]
  pendingHeroUnlocks: Record<string, boolean>
}

function matchesSouvenir(
  item: Souvenir,
  filters: SouvenirFilters,
  excludedFilter?: FilterDimension,
) {
  if (
    excludedFilter !== 'status' &&
    filters.statusFilter !== 'all' &&
    (filters.statusFilter === 'completed' ? !item.completed : item.completed)
  ) return false

  if (
    excludedFilter !== 'availability' &&
    filters.availabilityFilter !== 'all' &&
    (filters.availabilityFilter === 'exclusive'
      ? item.poolType !== 'hero_exclusive'
      : item.poolType !== 'shared_main' && item.poolType !== 'universal_flex')
  ) return false

  if (
    excludedFilter !== 'unlock' &&
    filters.unlockFilter !== 'all' &&
    (filters.unlockFilter === 'unlocked'
      ? !item.heroes.some((hero) => filters.pendingHeroUnlocks[hero.id] ?? hero.unlocked)
      : item.heroes.some((hero) => filters.pendingHeroUnlocks[hero.id] ?? hero.unlocked))
  ) return false

  if (
    excludedFilter !== 'hero' &&
    filters.selectedHero !== null &&
    !item.heroes.some((hero) => hero.id === filters.selectedHero)
  ) return false

  if (
    excludedFilter !== 'tags' &&
    filters.selectedTags.length > 0 &&
    !filters.selectedTags.some((tag) => item.tags.includes(tag))
  ) return false

  const normalizedQuery = filters.query.trim().toLocaleLowerCase()
  return !normalizedQuery ||
    `${item.name} ${item.category} ${item.description} ${item.tags.join(' ')} ${item.heroes.map((hero) => hero.name).join(' ')}`
      .toLocaleLowerCase()
      .includes(normalizedQuery)
}

async function responseJson<T>(response: Response): Promise<T> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error(
      response.ok
        ? 'The server returned an invalid response.'
        : `The request failed with HTTP ${response.status}.`,
    )
  }
  if (!response.ok) {
    const message =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : 'The request could not be completed.'
    throw new Error(message)
  }
  return body as T
}

function CatalogImage({
  src,
  className,
  fallback,
}: {
  src: string
  className: string
  fallback: string
}) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return <span className={`${className} image-fallback`} aria-hidden="true">{fallback}</span>
  }
  return (
    <img
      className={className}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

async function fetchCatalogData(): Promise<{ souvenirs: Souvenir[]; heroes: Hero[] }> {
  const [souvenirsResponse, heroesResponse] = await Promise.all([
    fetch('/api/souvenirs'),
    fetch('/api/heroes'),
  ])
  const [souvenirs, heroes] = await Promise.all([
    responseJson<Souvenir[]>(souvenirsResponse),
    responseJson<Hero[]>(heroesResponse),
  ])
  return { souvenirs, heroes }
}

function App() {
  const [souvenirs, setSouvenirs] = useState<Souvenir[]>([])
  const [heroes, setHeroes] = useState<Hero[]>([])
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [pendingHeroUnlocks, setPendingHeroUnlocks] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('all')
  const [unlockFilter, setUnlockFilter] = useState<UnlockFilter>('all')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [selectedHero, setSelectedHero] = useState<string | null>(null)
  const [groupByCategory, setGroupByCategory] = useState(true)
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savingHeroChanges, setSavingHeroChanges] = useState(false)
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null)
  const [importIssues, setImportIssues] = useState<ImportIssue[]>([])
  const fileInput = useRef<HTMLInputElement>(null)

  const loadCatalog = async () => {
    try {
      const catalog = await fetchCatalogData()
      setSouvenirs(catalog.souvenirs)
      setHeroes(catalog.heroes)
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not load the catalog.',
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    fetchCatalogData()
      .then((catalog) => {
        if (active) {
          setSouvenirs(catalog.souvenirs)
          setHeroes(catalog.heroes)
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setFeedback({
            error: true,
            message: error instanceof Error ? error.message : 'Could not load the catalog.',
          })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const completedCount = souvenirs.filter((item) => item.completed).length
  const unlockedHeroCount = heroes.filter(
    (hero) => pendingHeroUnlocks[hero.id] ?? hero.unlocked,
  ).length
  const activeFilters = useMemo<SouvenirFilters>(() => ({
    query,
    statusFilter,
    availabilityFilter,
    unlockFilter,
    selectedHero,
    selectedTags,
    pendingHeroUnlocks,
  }), [availabilityFilter, pendingHeroUnlocks, query, selectedHero, selectedTags, statusFilter, unlockFilter])
  const facetSouvenirs = useMemo(() => {
    const filter = (excludedFilter?: FilterDimension) =>
      souvenirs.filter((item) => matchesSouvenir(item, activeFilters, excludedFilter))
    return {
      visible: filter(),
      status: filter('status'),
      availability: filter('availability'),
      unlock: filter('unlock'),
      hero: filter('hero'),
      tags: filter('tags'),
    }
  }, [activeFilters, souvenirs])
  const visibleSouvenirs = facetSouvenirs.visible
  const statusAllCount = facetSouvenirs.status.length
  const statusIncompleteCount = facetSouvenirs.status.filter((item) => !item.completed).length
  const statusCompletedCount = facetSouvenirs.status.length - statusIncompleteCount
  const exclusiveCount = facetSouvenirs.availability.filter((item) => item.poolType === 'hero_exclusive').length
  const sharedCount = facetSouvenirs.availability.filter(
    (item) => item.poolType === 'shared_main' || item.poolType === 'universal_flex',
  ).length
  const unlockedSouvenirCount = facetSouvenirs.unlock.filter(
    (item) => item.heroes.some((hero) => pendingHeroUnlocks[hero.id] ?? hero.unlocked),
  ).length
  const lockedSouvenirCount = facetSouvenirs.unlock.length - unlockedSouvenirCount
  const pendingHeroUnlockCount = Object.keys(pendingHeroUnlocks).length
  const heroCounts = useMemo(() => {
    const counts = new Map(heroes.map((hero) => [hero.id, 0]))
    for (const item of facetSouvenirs.hero) {
      for (const heroId of new Set(item.heroes.map((hero) => hero.id))) {
        counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
      }
    }
    return counts
  }, [facetSouvenirs.hero, heroes])
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of facetSouvenirs.tags) {
      for (const tag of new Set(item.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return counts
  }, [facetSouvenirs.tags])
  const availableTags = [...new Set([...tagCounts.keys(), ...selectedTags])]
    .sort((left, right) => left.localeCompare(right))
  const souvenirGroups = useMemo(() => {
    const groups = new Map<string, Souvenir[]>()
    for (const item of visibleSouvenirs) {
      const category = item.primaryCategory?.trim() || item.category?.trim() || 'Uncategorized'
      const group = groups.get(category) ?? []
      group.push(item)
      groups.set(category, group)
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right))
  }, [visibleSouvenirs])

  const toggleTag = (tag: string) => {
    setSelectedTags((current) =>
      current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag],
    )
  }

  const handleCompletionChange = (item: Souvenir, completed: boolean) => {
    setPending((current) => {
      const next = { ...current }
      if (completed === item.completed) {
        delete next[item.id]
      } else {
        next[item.id] = completed
      }
      return next
    })
  }

  const saveCompletion = async (item: Souvenir) => {
    setSavingId(item.id)
    setFeedback(null)
    try {
      const response = await fetch(`/api/souvenirs/${encodeURIComponent(item.id)}/completion`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: pending[item.id] }),
      })
      const saved = await responseJson<Souvenir>(response)
      setSouvenirs((current) => current.map((entry) => (entry.id === saved.id ? saved : entry)))
      setPending((current) => {
        const next = { ...current }
        delete next[item.id]
        return next
      })
      setFeedback({ error: false, message: `Saved ${saved.name}.` })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : `Could not save ${item.name}.`,
      })
    } finally {
      setSavingId(null)
    }
  }

  const toggleHeroUnlock = (hero: Hero) => {
    const currentUnlockState = pendingHeroUnlocks[hero.id] ?? hero.unlocked
    const unlocked = !currentUnlockState
    setPendingHeroUnlocks((current) => {
      const next = { ...current }
      if (unlocked === hero.unlocked) delete next[hero.id]
      else next[hero.id] = unlocked
      return next
    })
    setFeedback(null)
  }

  const saveHeroUnlocks = async () => {
    const updates = heroes.flatMap((hero) => {
      const unlocked = pendingHeroUnlocks[hero.id]
      return unlocked === undefined ? [] : [{ id: hero.id, unlocked }]
    })
    if (updates.length === 0) return

    setSavingHeroChanges(true)
    setFeedback(null)
    try {
      const response = await fetch('/api/heroes/unlocked', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ heroes: updates }),
      })
      const saved = await responseJson<Hero[]>(response)
      const savedById = new Map(saved.map((hero) => [hero.id, hero]))
      setHeroes((current) => current.map((hero) => savedById.get(hero.id) ?? hero))
      setSouvenirs((current) => current.map((item) => ({
        ...item,
        heroes: item.heroes.map((assignment) => {
          const savedHero = savedById.get(assignment.id)
          return savedHero ? { ...assignment, unlocked: savedHero.unlocked } : assignment
        }),
      })))
      setPendingHeroUnlocks({})
      setFeedback({
        error: false,
        message: `Saved ${saved.length} hero lock change${saved.length === 1 ? '' : 's'}.`,
      })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not save hero lock changes.',
      })
    } finally {
      setSavingHeroChanges(false)
    }
  }

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    const extension = file.name.split('.').pop()?.toLowerCase()
    if (extension !== 'json' && extension !== 'csv') {
      setFeedback({ error: true, message: 'Choose a .json or .csv file.' })
      return
    }

    setFeedback(null)
    setImportIssues([])
    try {
      const response = await fetch(`/api/import?format=${extension}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: await file.text(),
      })
      let body: unknown
      try {
        body = await response.json()
      } catch {
        throw new Error(
          response.ok
            ? 'The server returned an invalid import response.'
            : `The import request failed with HTTP ${response.status}.`,
        )
      }
      if (typeof body !== 'object' || body === null) {
        throw new Error('The server returned an invalid import response.')
      }
      const result = body as ImportResult & { error?: string }
      setImportIssues(Array.isArray(result.errors) ? result.errors : [])
      if (!response.ok) {
        throw new Error(result.error || 'The import could not be completed.')
      }
      setFeedback({
        error: false,
        message: `Import complete: ${result.created} added, ${result.updated} updated.`,
      })
      setLoading(true)
      await loadCatalog()
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not import this file.',
      })
    }
  }

  const renderSouvenirCard = (item: Souvenir) => {
    const checked = pending[item.id] ?? item.completed
    const dirty = checked !== item.completed
    const unlocked = item.heroes.some((hero) => pendingHeroUnlocks[hero.id] ?? hero.unlocked)
    const primaryHeroes = item.heroes.filter((hero) => hero.role === 'main')
    const visibleHeroes = primaryHeroes.length > 0 ? primaryHeroes : item.heroes
    const heroNames = visibleHeroes.slice(0, 3).map((hero) => hero.name)
    const remainingHeroes = visibleHeroes.length - heroNames.length
    const availability = item.poolType === 'hero_exclusive'
      ? 'Exclusive'
      : item.poolType === 'shared_main' || item.poolType === 'universal_flex'
        ? 'Shared'
        : 'Unclassified'

    return (
      <article className={`souvenir-card${item.completed ? ' is-completed' : ''}`} key={item.id}>
        <div className="card-topline">
          <div className="card-badges">
            <span className="card-category">{item.primaryCategory || item.category || 'UNCATEGORIZED'}</span>
            <span className={`availability-badge${availability === 'Exclusive' ? ' is-exclusive' : ''}`}>
              {availability}
            </span>
            <span className={`unlock-badge${unlocked ? ' is-unlocked' : ''}`}>
              {unlocked ? 'Unlocked' : 'Locked'}
            </span>
          </div>
          <span className={`status-mark${item.completed ? ' mark-complete' : ''}`} aria-label={item.completed ? 'Completed' : 'Incomplete'}>
            {item.completed ? '✓' : '○'}
          </span>
        </div>
        <div className="souvenir-title">
          <CatalogImage src={item.iconUrl} className="souvenir-icon" fallback="✦" />
          <h2>{item.name}</h2>
        </div>
        {item.heroes.length > 0 && (
          <p className="hero-line">
            {heroNames.join(' · ')}{remainingHeroes > 0 ? ` +${remainingHeroes}` : ''}
          </p>
        )}
        <p className="card-description">{item.description || 'No notes added yet.'}</p>
        {item.tags.length > 0 && (
          <div className="card-tags" aria-label={`Tags: ${item.tags.join(', ')}`}>
            {item.tags.map((tag) => <span className="souvenir-tag" key={tag}>{tag}</span>)}
          </div>
        )}
        <div className="card-footer">
          <label className="completion-control">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => handleCompletionChange(item, event.target.checked)}
            />
            <span>{checked ? 'Collected' : 'Mark collected'}</span>
          </label>
          <button
            className={`save-button${dirty ? ' save-ready' : ''}`}
            type="button"
            disabled={!dirty || savingId === item.id}
            onClick={() => void saveCompletion(item)}
          >
            {savingId === item.id ? 'Saving…' : 'Save'}
          </button>
        </div>
      </article>
    )
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Souvenir Ledger home">
          <span className="brand-mark" aria-hidden="true">S</span>
          <span>FIELD NOTES <span className="brand-divider">/</span> COLLECTION LOG</span>
        </a>
        <span className="local-badge"><span aria-hidden="true">●</span> LOCAL LIBRARY</span>
      </header>

      <section className="intro" aria-labelledby="page-title">
        <p className="eyebrow">YOUR PERSONAL ARCHIVE</p>
        <h1 id="page-title">Souvenir ledger</h1>
        <p className="intro-copy">
          Keep track of the pieces you have collected. Your catalog and progress stay in your local database.
        </p>
        <div className="collection-summary" aria-live="polite">
          <span><strong>{souvenirs.length}</strong> {souvenirs.length === 1 ? 'entry' : 'entries'}</span>
          <span className="summary-separator" aria-hidden="true">/</span>
          <span><strong>{completedCount}</strong> completed</span>
          <span className="summary-separator" aria-hidden="true">/</span>
          <span><strong>{souvenirs.length - completedCount}</strong> to find</span>
        </div>
      </section>

      <section className="toolbar" aria-label="Catalog controls">
        <label className="search-field">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <span className="visually-hidden">Search souvenirs</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search your collection..."
          />
          {query && (
            <button className="clear-search" type="button" onClick={() => setQuery('')} aria-label="Clear search">
              ×
            </button>
          )}
        </label>

        <div className="toolbar-actions">
          <label className="button button-muted import-button">
            <span aria-hidden="true">↑</span> Import
            <input ref={fileInput} type="file" accept=".json,.csv,application/json,text/csv" onChange={handleImport} />
          </label>
          <a className="button button-muted export-button" href="/api/export?format=csv" download>
            <span aria-hidden="true">↓</span> Export
          </a>
        </div>
      </section>

      <section className="hero-filter-section" aria-labelledby="hero-filter-title">
        <div className="hero-filter-header">
          <div>
            <p className="eyebrow">BROWSE THE ROSTER</p>
            <h2 id="hero-filter-title">Filter by hero</h2>
          </div>
          <div className="hero-roster-summary">
            <span>{selectedHero ? heroes.find((hero) => hero.id === selectedHero)?.name : 'All heroes'}</span>
            <span>{unlockedHeroCount} unlocked · {heroes.length - unlockedHeroCount} locked</span>
          </div>
        </div>
        <div className="hero-card-grid" role="group" aria-label="Choose a hero">
          <button
            type="button"
            className={`hero-filter-card${selectedHero === null ? ' is-selected' : ''}`}
            aria-pressed={selectedHero === null}
            onClick={() => setSelectedHero(null)}
          >
            <span className="hero-card-portrait all-heroes-portrait" aria-hidden="true">ALL</span>
            <span className="hero-card-name">All heroes</span>
            <span className="hero-card-count">{facetSouvenirs.hero.length} souvenirs</span>
          </button>
          {heroes.map((hero) => {
            const unlocked = pendingHeroUnlocks[hero.id] ?? hero.unlocked
            return (
              <div className="hero-roster-card" key={hero.id}>
                <button
                  type="button"
                  className={`hero-filter-card${selectedHero === hero.id ? ' is-selected' : ''}`}
                  aria-pressed={selectedHero === hero.id}
                  onClick={() => setSelectedHero(hero.id)}
                >
                  <span className="hero-card-portrait">
                    <CatalogImage
                      src={hero.iconUrl}
                      className="hero-card-icon"
                      fallback={hero.name.slice(0, 1)}
                    />
                  </span>
                  <span className="hero-card-name">{hero.name}</span>
                  <span className="hero-card-count">{heroCounts.get(hero.id) ?? 0} souvenirs</span>
                  <span className={`hero-lock-state${unlocked ? ' is-unlocked' : ''}`}>
                    {unlocked ? 'Unlocked' : 'Locked'}
                  </span>
                </button>
                <button
                  type="button"
                  className={`hero-unlock-toggle${unlocked ? ' is-unlocked' : ''}`}
                  aria-label={unlocked ? `Lock ${hero.name}` : `Unlock ${hero.name}`}
                  aria-pressed={unlocked}
                  disabled={savingHeroChanges}
                  onClick={() => toggleHeroUnlock(hero)}
                >
                  {unlocked ? 'Lock hero' : 'Unlock hero'}
                </button>
              </div>
            )
          })}
        </div>
        <div className="hero-filter-footer">
          <span>
            {pendingHeroUnlockCount === 0
              ? 'Hero lock changes are saved.'
              : `${pendingHeroUnlockCount} unsaved hero lock change${pendingHeroUnlockCount === 1 ? '' : 's'}`}
          </span>
          <button
            type="button"
            className="button button-gold hero-save-button"
            disabled={pendingHeroUnlockCount === 0 || savingHeroChanges}
            onClick={() => void saveHeroUnlocks()}
          >
            {savingHeroChanges ? 'Saving…' : 'Save hero changes'}
          </button>
        </div>
      </section>

      <nav className="filter-row" aria-label="Filter by completion">
        {([
          ['all', 'All items', statusAllCount],
          ['incomplete', 'To find', statusIncompleteCount],
          ['completed', 'Collected', statusCompletedCount],
        ] as const).map(([value, label, count]) => (
          <button
            key={value}
            type="button"
            className={`filter-button${statusFilter === value ? ' is-active' : ''}`}
            aria-pressed={statusFilter === value}
            onClick={() => setStatusFilter(value)}
          >
            {label}<span>{count}</span>
          </button>
        ))}
        <div className="catalog-view-actions">
          <span className="result-count">
            {visibleSouvenirs.length} {visibleSouvenirs.length === 1 ? 'result' : 'results'}
          </span>
          <button
            type="button"
            className={`group-toggle${groupByCategory ? ' is-active' : ''}`}
            aria-pressed={groupByCategory}
            onClick={() => setGroupByCategory((current) => !current)}
          >
            Group by primary category
          </button>
        </div>
      </nav>

      <section className="facet-panel" aria-label="Souvenir filters">
        <div className="facet-block">
          <div className="facet-heading">
            <h2>Hero availability</h2>
          </div>
          <div className="facet-options" role="group" aria-label="Filter by hero availability">
            {([
              ['all', 'All', facetSouvenirs.availability.length],
              ['exclusive', 'Exclusive', exclusiveCount],
              ['shared', 'Shared', sharedCount],
            ] as const).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                className={`facet-button${availabilityFilter === value ? ' is-selected' : ''}`}
                aria-pressed={availabilityFilter === value}
                onClick={() => setAvailabilityFilter(value)}
              >
                {label}<span>{count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="facet-block">
          <div className="facet-heading">
            <h2>Unlock status</h2>
            <span>Unlocked when any assigned hero is unlocked</span>
          </div>
          <div className="facet-options" role="group" aria-label="Filter by unlock status">
            {([
              ['all', 'All', facetSouvenirs.unlock.length],
              ['unlocked', 'Unlocked', unlockedSouvenirCount],
              ['locked', 'Locked', lockedSouvenirCount],
            ] as const).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                className={`facet-button${unlockFilter === value ? ' is-selected' : ''}`}
                aria-pressed={unlockFilter === value}
                onClick={() => setUnlockFilter(value)}
              >
                {label}<span>{count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="facet-block">
          <div className="facet-heading">
            <h2>Souvenir tags</h2>
            <span>Matches any selected tag</span>
            {selectedTags.length > 0 && (
              <button className="clear-filters" type="button" onClick={() => setSelectedTags([])}>
                Clear tags
              </button>
            )}
          </div>
          <div className="tag-filters" role="group" aria-label="Filter by souvenir tag">
            {availableTags.map((tag) => {
              const selected = selectedTags.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  className={`tag-filter${selected ? ' is-selected' : ''}`}
                  aria-pressed={selected}
                  onClick={() => toggleTag(tag)}
                >
                  {tag}<span>{tagCounts.get(tag)}</span>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {feedback && (
        <div className={`feedback${feedback.error ? ' feedback-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss message">×</button>
        </div>
      )}
      {importIssues.length > 0 && (
        <ul className="import-issues" aria-label="Import row errors">
          {importIssues.map((issue, index) => (
            <li key={`${issue.row}-${index}`}>Row {issue.row}: {issue.message}</li>
          ))}
        </ul>
      )}

      {loading ? (
        <div className="empty-state" role="status">Loading your collection…</div>
      ) : souvenirs.length === 0 ? (
        <div className="empty-state">
          <span className="empty-emblem" aria-hidden="true">✦</span>
          <p className="eyebrow">A FRESH PAGE</p>
          <h2>Your ledger is waiting</h2>
          <p>Import a JSON or CSV catalog to start tracking your collection.</p>
          <button type="button" className="button button-gold" onClick={() => fileInput.current?.click()}>
            Import a catalog
          </button>
        </div>
      ) : visibleSouvenirs.length === 0 ? (
        <div className="empty-state compact-empty">
          <h2>No matches found</h2>
          <p>Try another search or choose a different completion filter.</p>
        </div>
      ) : groupByCategory ? (
        <section className="category-groups" aria-label="Souvenirs grouped by primary category">
          {souvenirGroups.map(([category, items], index) => {
            const headingId = `category-${index}`
            return (
              <section className="category-group" key={category} aria-labelledby={headingId}>
                <div className="category-heading">
                  <h2 id={headingId}>{category}</h2>
                  <div className="category-count" aria-label={`${items.length} souvenirs`}>
                    <span>COUNT</span>
                    <strong>{items.length}</strong>
                  </div>
                </div>
                <div className="catalog-grid" aria-label={`${category} souvenirs`}>
                  {items.map(renderSouvenirCard)}
                </div>
              </section>
            )
          })}
        </section>
      ) : (
        <section className="catalog-grid" aria-label="Souvenir entries">
          {visibleSouvenirs.map(renderSouvenirCard)}
        </section>
      )}

      <footer className="page-footer">
        <span>Stored on this device · SQLite</span>
        <a href="/api/export?format=json" download>Download JSON backup</a>
      </footer>
    </main>
  )
}

export default App
