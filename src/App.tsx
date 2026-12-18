import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import './App.css'
import CollectionTools from './CollectionTools'
import SouvenirPath from './SouvenirPathPage'
import { ROUTES, routeLinkClick, useRoute } from './routes'
import { apiFetch, apiRequest, exportLinkClick } from './collectionStorage'
import { calculateHeroExclusiveProgress } from './heroExclusiveProgress'
import { loadImagePixels, readFileAsDataUrl } from './imagePixels'
import { analyzeScreenshot } from './screenshotGrid'
import type {
  Account,
  AvailabilityFilter,
  Hero,
  ActivityEntry,
  PointTransaction,
  Souvenir,
  StatusFilter,
  UnlockFilter,
} from './types'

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
type HeroUnlockSaveResult = {
  heroes: Hero[]
  account: Account
  pointsSpent: number
}
type AccountEditorDraft = {
  level: string
  points: string
  nextUpgradeCost: string
}
type GameRewardDraft = {
  pointsPerWin: string
  pointsPerLoss: string
  averageMatchMinutes: string
}
type ProgressGoal = {
  id: 'levels' | 'heroes' | 'both'
  label: string
  totalCost: number
  pointsNeeded: number
}
type ItemMetadata = {
  wishlist: boolean
  priority: string
  notes: string
  group: string
}
type CompletionHistorySortKey = 'date' | 'souvenir' | 'category' | 'status'

const compareSouvenirIds = (a: Souvenir, b: Souvenir) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const INITIAL_ACCOUNT_LEVEL = 34
const INITIAL_UPGRADE_COST = 88
const UPGRADE_COST_INCREMENT = 2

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

function formatCollectedAt(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function formatTransactionDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function getGamesNeeded(pointsNeeded: number, pointsPerGame: number) {
  if (pointsNeeded <= 0) return 0
  return pointsPerGame > 0 ? Math.ceil(pointsNeeded / pointsPerGame) : null
}

function displayGamesNeeded(pointsNeeded: number, pointsPerGame: number, outcome: 'win' | 'loss') {
  const games = getGamesNeeded(pointsNeeded, pointsPerGame)
  if (games === null) return 'Set reward'
  const pluralOutcome = outcome === 'loss' ? 'losses' : 'wins'
  return `${games.toLocaleString()} ${games === 1 ? outcome : pluralOutcome}`
}

function displayMatchTime(pointsNeeded: number, pointsPerGame: number, averageMatchMinutes: number) {
  const games = getGamesNeeded(pointsNeeded, pointsPerGame)
  if (games === null) return 'Set reward'
  if (games === 0) return '0m'
  if (averageMatchMinutes <= 0) return 'Set average'
  const totalMinutes = Math.ceil(games * averageMatchMinutes)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  return minutes === 0 ? `${hours.toLocaleString()}h` : `${hours.toLocaleString()}h ${minutes}m`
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

async function fetchCatalogData(): Promise<{
  souvenirs: Souvenir[]
  heroes: Hero[]
  account: Account
  transactions: PointTransaction[]
  activity: ActivityEntry[]
}> {
  const [souvenirsResponse, heroesResponse, accountResponse, transactionsResponse, activityResponse] = await Promise.all([
    apiFetch('/api/souvenirs'),
    apiFetch('/api/heroes'),
    apiFetch('/api/account'),
    apiFetch('/api/account/transactions'),
    apiFetch('/api/activity'),
  ])
  const [souvenirs, heroes, account, transactions, activity] = await Promise.all([
    responseJson<Souvenir[]>(souvenirsResponse),
    responseJson<Hero[]>(heroesResponse),
    responseJson<Account>(accountResponse),
    responseJson<PointTransaction[]>(transactionsResponse),
    responseJson<ActivityEntry[]>(activityResponse),
  ])
  return { souvenirs, heroes, account, transactions, activity }
}

function App() {
  const [souvenirs, setSouvenirs] = useState<Souvenir[]>([])
  const [heroes, setHeroes] = useState<Hero[]>([])
  const [account, setAccount] = useState<Account | null>(null)
  const [pointTransactions, setPointTransactions] = useState<PointTransaction[]>([])
  const [activity, setActivity] = useState<ActivityEntry[]>([])
  const [completionHistorySort, setCompletionHistorySort] = useState<{
    key: CompletionHistorySortKey
    direction: 'asc' | 'desc'
  }>({ key: 'date', direction: 'desc' })
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [pendingHeroUnlocks, setPendingHeroUnlocks] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [pointsToAdd, setPointsToAdd] = useState('')
  const [accountEditor, setAccountEditor] = useState<AccountEditorDraft | null>(null)
  const [gameRewardDraft, setGameRewardDraft] = useState<GameRewardDraft>({
    pointsPerWin: '0',
    pointsPerLoss: '0',
    averageMatchMinutes: '40',
  })
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('all')
  const [unlockFilter, setUnlockFilter] = useState<UnlockFilter>('all')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [selectedHero, setSelectedHero] = useState<string | null>(null)
  const [groupByCategory, setGroupByCategory] = useState(true)
  const [sortById, setSortById] = useState(false)
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savingHeroChanges, setSavingHeroChanges] = useState(false)
  const [savingHeroCompletionId, setSavingHeroCompletionId] = useState<string | null>(null)
  const [savingAccount, setSavingAccount] = useState(false)
  const [reversingTransactionId, setReversingTransactionId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null)
  const [importIssues, setImportIssues] = useState<ImportIssue[]>([])
  const [advancedItems, setAdvancedItems] = useState<Souvenir[]>([])
  const [route, navigate] = useRoute()
  const [advancedReady, setAdvancedReady] = useState(false)
  const [viewMode, setViewMode] = useState<'cards' | 'compact' | 'table'>('cards')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [detailItem, setDetailItem] = useState<Souvenir | null>(null)
  const [itemMetadata, setItemMetadata] = useState<Record<string, ItemMetadata>>(() => {
    try {
      return JSON.parse(localStorage.getItem('ledger:item-meta') ?? '{}') as Record<string, ItemMetadata>
    } catch {
      return {}
    }
  })
  const fileInput = useRef<HTMLInputElement>(null)

  const loadCatalog = async () => {
    try {
      const catalog = await fetchCatalogData()
      setSouvenirs(catalog.souvenirs)
      setHeroes(catalog.heroes)
      setAccount(catalog.account)
      setPointTransactions(catalog.transactions)
      setActivity(catalog.activity)
      setGameRewardDraft({
        pointsPerWin: String(catalog.account.pointsPerWin),
        pointsPerLoss: String(catalog.account.pointsPerLoss),
        averageMatchMinutes: String(catalog.account.averageMatchMinutes),
      })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not load the catalog.',
      })
    } finally {
      setLoading(false)
    }
  }

  const refreshPointTransactions = async () => {
    const response = await apiFetch('/api/account/transactions')
    setPointTransactions(await responseJson<PointTransaction[]>(response))
  }

  const refreshActivity = async () => {
    const response = await apiFetch('/api/activity')
    setActivity(await responseJson<ActivityEntry[]>(response))
  }

  useEffect(() => {
    let active = true
    fetchCatalogData()
      .then((catalog) => {
        if (active) {
          setSouvenirs(catalog.souvenirs)
          setHeroes(catalog.heroes)
          setAccount(catalog.account)
          setPointTransactions(catalog.transactions)
          setActivity(catalog.activity)
          setGameRewardDraft({
            pointsPerWin: String(catalog.account.pointsPerWin),
            pointsPerLoss: String(catalog.account.pointsPerLoss),
            averageMatchMinutes: String(catalog.account.averageMatchMinutes),
          })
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
  const completionHistory = useMemo(
    () => activity.filter((entry) => entry.entityType === 'souvenir_completion'),
    [activity],
  )
  const sortedCompletionHistory = useMemo(() => {
    const valueFor = (entry: ActivityEntry, key: CompletionHistorySortKey) => {
      if (key === 'date') return Date.parse(entry.createdAt)
      if (key === 'souvenir') {
        return typeof entry.details.name === 'string' ? entry.details.name : entry.entityId
      }
      if (key === 'category') {
        return typeof entry.details.category === 'string' ? entry.details.category : 'Souvenir'
      }
      return entry.action === 'marked_collected' ? 'Collected' : 'Incomplete'
    }
    return [...completionHistory].sort((left, right) => {
      const leftValue = valueFor(left, completionHistorySort.key)
      const rightValue = valueFor(right, completionHistorySort.key)
      const comparison = typeof leftValue === 'number' && typeof rightValue === 'number'
        ? leftValue - rightValue
        : String(leftValue).localeCompare(String(rightValue))
      return (completionHistorySort.direction === 'asc' ? comparison : -comparison)
        || right.id - left.id
    })
  }, [completionHistory, completionHistorySort])
  const toggleCompletionHistorySort = (key: CompletionHistorySortKey) => {
    setCompletionHistorySort((current) => ({
      key,
      direction: current.key === key
        ? current.direction === 'asc' ? 'desc' : 'asc'
        : key === 'date' ? 'desc' : 'asc',
    }))
  }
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
  const baseDisplayedSouvenirs = advancedReady ? advancedItems : visibleSouvenirs
  const displayedSouvenirs = useMemo(
    () => (sortById ? [...baseDisplayedSouvenirs].sort(compareSouvenirIds) : baseDisplayedSouvenirs),
    [baseDisplayedSouvenirs, sortById],
  )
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
  const pendingHeroUnlockCost =
    Object.values(pendingHeroUnlocks).filter(Boolean).length * (account?.heroUnlockCost ?? 100)
  const progressGoals = useMemo<ProgressGoal[]>(() => {
    if (!account) return []
    const remainingLevels = account.maxLevel - account.level
    const levelCost = account.nextUpgradeCost === null
      ? 0
      : remainingLevels * (account.nextUpgradeCost + remainingLevels - 1)
    const heroCost = heroes.filter((hero) => !hero.unlocked).length * account.heroUnlockCost
    const goals: Omit<ProgressGoal, 'pointsNeeded'>[] = [
      { id: 'levels', label: 'Reach max level', totalCost: levelCost },
      { id: 'heroes', label: 'Unlock all locked heroes', totalCost: heroCost },
      { id: 'both', label: 'Max level + all heroes', totalCost: levelCost + heroCost },
    ]
    return goals.map((goal) => ({
      ...goal,
      pointsNeeded: Math.max(0, goal.totalCost - account.points),
    }))
  }, [account, heroes])
  const heroCounts = useMemo(() => {
    const counts = new Map(heroes.map((hero) => [hero.id, 0]))
    for (const item of facetSouvenirs.hero) {
      for (const heroId of new Set(item.heroes.map((hero) => hero.id))) {
        counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
      }
    }
    return counts
  }, [facetSouvenirs.hero, heroes])
  const heroExclusiveProgress = useMemo(
    () => calculateHeroExclusiveProgress(heroes, souvenirs),
    [heroes, souvenirs],
  )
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
    for (const item of displayedSouvenirs) {
      const category = item.primaryCategory?.trim() || item.category?.trim() || 'Uncategorized'
      const group = groups.get(category) ?? []
      group.push(item)
      groups.set(category, group)
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right))
  }, [displayedSouvenirs])

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const saveBatchCompletion = async (items: Souvenir[], completed: boolean): Promise<number | null> => {
    setSavingId('bulk')
    setFeedback(null)
    try {
      const responses = await Promise.all(items.map((item) => apiFetch(
        `/api/souvenirs/${encodeURIComponent(item.id)}/completion`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ completed }),
        },
      ).then(responseJson<Souvenir>)))
      const savedById = new Map(responses.map((item) => [item.id, item]))
      setSouvenirs((current) => current.map((item) => savedById.get(item.id) ?? item))
      setPending((current) => {
        const next = { ...current }
        for (const item of items) delete next[item.id]
        return next
      })
      void refreshActivity()
      return responses.length
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not complete the bulk update.',
      })
      return null
    } finally {
      setSavingId(null)
    }
  }

  const bulkCompletion = async (completed: boolean) => {
    const items = souvenirs.filter((item) => selectedIds.has(item.id))
    if (items.length === 0) return
    const saved = await saveBatchCompletion(items, completed)
    if (saved === null) return
    setSelectedIds(new Set())
    setFeedback({ error: false, message: `Updated ${saved} souvenirs.` })
  }

  // Marks the souvenirs shown as collected in a grid screenshot. Only collected cells are applied; gray cells are left as they are.
  const importScreenshot = async (file: File) => {
    setFeedback(null)
    setSavingId('screenshot')
    let items: Souvenir[]
    try {
      // The game's grid is ordered by souvenir id, so icons are matched in that order.
      const ordered = [...souvenirs].sort(compareSouvenirIds)
      const screenshotUrl = await readFileAsDataUrl(file)
      const [screenshot, icons] = await Promise.all([
        loadImagePixels(screenshotUrl),
        Promise.all(ordered.map((item) => loadImagePixels(item.iconUrl))),
      ])
      const { collected } = analyzeScreenshot(screenshot, icons)
      items = ordered.filter((item, index) => collected[index] && !item.completed)
    } catch (error) {
      setSavingId(null)
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not read the screenshot.',
      })
      return
    }
    if (items.length === 0) {
      setSavingId(null)
      setFeedback({ error: false, message: 'No new collected souvenirs found in the screenshot.' })
      return
    }
    const saved = await saveBatchCompletion(items, true)
    if (saved !== null) setFeedback({ error: false, message: `Marked ${saved} souvenirs collected from the screenshot.` })
  }

  const notify = (message: string) => {
    setFeedback({ error: false, message })
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Souvenir Ledger', { body: message })
    }
  }

  const updateDetailMeta = (patch: Partial<(typeof itemMetadata)[string]>) => {
    if (!detailItem) return
    setItemMetadata((current) => {
      const currentMeta = current[detailItem.id] ?? {
        wishlist: false,
        priority: 'none',
        notes: '',
        group: '',
      }

      const next = {
        ...current,
        [detailItem.id]: {
          ...currentMeta,
          ...patch,
        }
      }
      localStorage.setItem('ledger:item-meta', JSON.stringify(next))
      window.dispatchEvent(new CustomEvent('ledger-storage-change', { detail: 'ledger:item-meta' }))
      const metadata = next[detailItem.id]
      void apiRequest(`/api/souvenirs/${encodeURIComponent(detailItem.id)}/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wishlist: metadata.wishlist,
          priority: { none: 0, low: 1, medium: 3, high: 5 }[metadata.priority],
          notes: metadata.notes,
          group: metadata.group,
        }),
      }).catch((error: unknown) => setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not save souvenir preferences.',
      }))
      return next
    })
  }

  const handleAdvancedItems = useCallback((items: Souvenir[]) => {
    setAdvancedItems(items)
    setAdvancedReady(true)
  }, [])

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
      const response = await apiFetch(`/api/souvenirs/${encodeURIComponent(item.id)}/completion`, {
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
      void refreshActivity()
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

  const toggleHeroCompleted = async (hero: Hero) => {
    setSavingHeroCompletionId(hero.id)
    setFeedback(null)
    try {
      const response = await apiFetch(`/api/heroes/${encodeURIComponent(hero.id)}/completed`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: !hero.completed }),
      })
      const saved = await responseJson<Hero>(response)
      setHeroes((current) => current.map((entry) => (entry.id === saved.id ? { ...entry, completed: saved.completed } : entry)))
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not update the hero.',
      })
    } finally {
      setSavingHeroCompletionId(null)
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
      const response = await apiFetch('/api/heroes/unlocked', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ heroes: updates }),
      })
      const result = await responseJson<HeroUnlockSaveResult>(response)
      const savedById = new Map(result.heroes.map((hero) => [hero.id, hero]))
      setAccount(result.account)
      await refreshPointTransactions()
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
        message: `Saved ${result.heroes.length} hero lock change${result.heroes.length === 1 ? '' : 's'}; spent ${result.pointsSpent} points.`,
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

  const handleAddPoints = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amount = Number(pointsToAdd)
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000) {
      setFeedback({ error: true, message: 'Enter a whole number between 1 and 1,000,000.' })
      return
    }

    setSavingAccount(true)
    setFeedback(null)
    try {
      const response = await apiFetch('/api/account/points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount }),
      })
      const updatedAccount = await responseJson<Account>(response)
      setAccount(updatedAccount)
      await refreshPointTransactions()
      setPointsToAdd('')
      setFeedback({ error: false, message: `Added ${amount} points to your account.` })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not add points.',
      })
    } finally {
      setSavingAccount(false)
    }
  }

  const upgradeAccount = async () => {
    if (!account || account.nextUpgradeCost === null) return

    setSavingAccount(true)
    setFeedback(null)
    try {
      const response = await apiFetch('/api/account/upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const result = await responseJson<{ account: Account; cost: number }>(response)
      setAccount(result.account)
      await refreshPointTransactions()
      setFeedback({
        error: false,
        message: `Upgraded to level ${result.account.level} for ${result.cost} points.`,
      })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not upgrade the account.',
      })
    } finally {
      setSavingAccount(false)
    }
  }

  const openAccountEditor = () => {
    if (!account) return
    setAccountEditor({
      level: String(account.level),
      points: String(account.points),
      nextUpgradeCost: account.nextUpgradeCost === null ? '' : String(account.nextUpgradeCost),
    })
    setFeedback(null)
  }

  const changeAccountLevel = (levelValue: string) => {
    if (!account) return
    const level = Number(levelValue)
    const nextUpgradeCost = !levelValue || !Number.isInteger(level) || level >= account.maxLevel
      ? ''
      : String(INITIAL_UPGRADE_COST + (level - INITIAL_ACCOUNT_LEVEL) * UPGRADE_COST_INCREMENT)
    setAccountEditor((current) => current && ({
      ...current,
      level: levelValue,
      nextUpgradeCost,
    }))
  }

  const saveAccountSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!account || !accountEditor) return
    const level = Number(accountEditor.level)
    const points = Number(accountEditor.points)
    const nextUpgradeCost = level === account.maxLevel ? null : Number(accountEditor.nextUpgradeCost)
    if (
      !Number.isSafeInteger(level) ||
      level < 0 ||
      level > account.maxLevel ||
      !Number.isSafeInteger(points) ||
      points < 0 ||
      (nextUpgradeCost !== null && (
        !Number.isSafeInteger(nextUpgradeCost) || nextUpgradeCost < 0 || nextUpgradeCost > 1000000000
      ))
    ) {
      setFeedback({ error: true, message: 'Enter valid whole-number account values.' })
      return
    }

    setSavingAccount(true)
    setFeedback(null)
    try {
      const response = await apiFetch('/api/account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level, points, nextUpgradeCost }),
      })
      const updatedAccount = await responseJson<Account>(response)
      setAccount(updatedAccount)
      await refreshPointTransactions()
      setAccountEditor(null)
      setFeedback({ error: false, message: 'Account values saved.' })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not save account values.',
      })
    } finally {
      setSavingAccount(false)
    }
  }

  const reversePointTransaction = async (transaction: PointTransaction) => {
    setReversingTransactionId(transaction.id)
    setFeedback(null)
    try {
      const response = await apiFetch(`/api/account/transactions/${transaction.id}/reverse`, {
        method: 'POST',
      })
      const result = await responseJson<{ account: Account; transactionId: number }>(response)
      setAccount(result.account)
      await refreshPointTransactions()
      setFeedback({ error: false, message: `Reversed "${transaction.description}".` })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not reverse this transaction.',
      })
    } finally {
      setReversingTransactionId(null)
    }
  }

  const saveGameRewards = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const pointsPerWin = Number(gameRewardDraft.pointsPerWin)
    const pointsPerLoss = Number(gameRewardDraft.pointsPerLoss)
    const averageMatchMinutes = Number(gameRewardDraft.averageMatchMinutes)
    if (
      !Number.isSafeInteger(pointsPerWin) ||
      pointsPerWin < 0 ||
      pointsPerWin > 1000000 ||
      !Number.isSafeInteger(pointsPerLoss) ||
      pointsPerLoss < 0 ||
      pointsPerLoss > 1000000 ||
      !Number.isFinite(averageMatchMinutes) ||
      averageMatchMinutes <= 0 ||
      averageMatchMinutes > 300
    ) {
      setFeedback({
        error: true,
        message: 'Enter whole-number game rewards between 0 and 1,000,000 and an average match time from 0.1 to 300 minutes.',
      })
      return
    }

    setSavingAccount(true)
    setFeedback(null)
    try {
      const response = await apiFetch('/api/account/game-rewards', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pointsPerWin, pointsPerLoss, averageMatchMinutes }),
      })
      const updatedAccount = await responseJson<Account>(response)
      setAccount(updatedAccount)
      setGameRewardDraft({
        pointsPerWin: String(updatedAccount.pointsPerWin),
        pointsPerLoss: String(updatedAccount.pointsPerLoss),
        averageMatchMinutes: String(updatedAccount.averageMatchMinutes),
      })
      setFeedback({ error: false, message: 'Game reward values saved.' })
    } catch (error) {
      setFeedback({
        error: true,
        message: error instanceof Error ? error.message : 'Could not save game reward values.',
      })
    } finally {
      setSavingAccount(false)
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
      const response = await apiFetch(`/api/import?format=${extension}`, {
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
    const collectedAt = formatCollectedAt(item.collectedAt)
    const availability = item.poolType === 'hero_exclusive'
      ? 'Exclusive'
      : item.poolType === 'shared_main' || item.poolType === 'universal_flex'
        ? 'Shared'
        : 'Unclassified'

    return (
      <article className={`souvenir-card${item.completed ? ' is-completed' : ''}${selectedIds.has(item.id) ? ' is-selected' : ''}`} key={item.id}>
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
        {collectedAt && (
          <p className="collected-at">Collected {collectedAt}</p>
        )}
        <div className="card-footer">
          <label className="selection-control">
            <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelected(item.id)} />
            Select
          </label>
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
          <button className="detail-button" type="button" onClick={() => setDetailItem(item)}>Details</button>
        </div>
      </article>
    )
  }

  return (
    <main className="app-shell" data-view-mode={viewMode}>
      <header className="topbar">
        <a className="brand" href="/souvenirs" onClick={(event) => routeLinkClick(event, navigate, '/souvenirs')} aria-label="Souvenir Ledger home">
          <span className="brand-mark" aria-hidden="true">S</span>
          <span>FIELD NOTES <span className="brand-divider">/</span> COLLECTION LOG</span>
        </a>
        <nav className="site-nav" aria-label="Pages">
          {ROUTES.map((item) => (
            <a
              key={item.path}
              href={item.path}
              className={route === item.route ? 'is-active' : undefined}
              aria-current={route === item.route ? 'page' : undefined}
              onClick={(event) => routeLinkClick(event, navigate, item.path)}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <span className="local-badge"><span aria-hidden="true">●</span> LOCAL LIBRARY</span>
      </header>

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

      {route === 'souvenirs' && (
        <>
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
        <div className="toolbar-actions">
          <label className="button button-muted import-button">
            <span aria-hidden="true">↑</span> Import
            <input ref={fileInput} type="file" accept=".json,.csv,application/json,text/csv" onChange={handleImport} />
          </label>
          <label className="button button-muted import-button">
            <span aria-hidden="true">↑</span> Import screenshot
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void importScreenshot(file)
              }}
            />
          </label>
          <a className="button button-muted export-button" href="/api/export?format=csv" download onClick={(event) => exportLinkClick(event, '/api/export?format=csv')}>
            <span aria-hidden="true">↓</span> Export
          </a>
        </div>
      </section>

        </>
      )}

      <CollectionTools
        page={route}
        souvenirs={souvenirs}
        heroes={heroes}
        account={account}
        transactions={pointTransactions}
        baseItems={visibleSouvenirs}
        onVisibleChange={handleAdvancedItems}
        onViewModeChange={setViewMode}
        selectedIds={selectedIds}
        onToggleSelected={toggleSelected}
        onOpenDetail={setDetailItem}
        onBulkCompletion={bulkCompletion}
        onNotify={notify}
        onAccountRefresh={() => void loadCatalog()}
      />

      {route === 'workspace' && (
      <details className="points-section" open>
        <summary className="points-section-summary">
          <span>
            <span className="eyebrow">POINTS</span>
            <strong>Account, history, and progress planner</strong>
          </span>
          <span className="points-section-summary-values">
            Level {account?.level ?? '—'} · {account?.points ?? '—'} points
          </span>
          <span className="points-section-chevron" aria-hidden="true">⌄</span>
        </summary>

        <div className="points-section-content">
      <section className="account-panel" aria-labelledby="account-title">
        <div className="account-panel-heading">
          <div>
            <p className="eyebrow">ACCOUNT PROGRESSION</p>
            <h2 id="account-title">Level and points</h2>
          </div>
          <div className="account-header-actions">
            <span className="account-level-badge">
              Level {account?.level ?? '—'} <span>/ {account?.maxLevel ?? 80}</span>
            </span>
            <button
              className="button button-muted account-edit-button"
              type="button"
              disabled={!account || savingAccount || savingHeroChanges}
              aria-expanded={accountEditor !== null}
              aria-controls="account-editor"
              onClick={() => accountEditor ? setAccountEditor(null) : openAccountEditor()}
            >
              {accountEditor ? 'Cancel editing' : 'Edit values'}
            </button>
          </div>
        </div>
        <div className="account-stat-grid" aria-live="polite">
          <div className="account-stat">
            <span>Current level</span>
            <strong>{account?.level ?? '—'}</strong>
          </div>
          <div className="account-stat">
            <span>Next upgrade cost</span>
            <strong>{account?.nextUpgradeCost === null ? 'Max level' : account?.nextUpgradeCost ?? '—'}</strong>
            {account?.nextUpgradeCost !== null && account && <small>points</small>}
          </div>
          <div className="account-stat">
            <span>Available points</span>
            <strong>{account?.points ?? '—'}</strong>
          </div>
        </div>
        {account && accountEditor ? (
          <form
            id="account-editor"
            className="account-editor"
            onSubmit={(event) => void saveAccountSettings(event)}
          >
            <label>
              Level
              <input
                type="number"
                min="0"
                max={account.maxLevel}
                step="1"
                required
                value={accountEditor.level}
                onChange={(event) => changeAccountLevel(event.target.value)}
              />
            </label>
            <label>
              Available points
              <input
                type="number"
                min="0"
                max={Number.MAX_SAFE_INTEGER}
                step="1"
                required
                value={accountEditor.points}
                onChange={(event) => setAccountEditor((current) => current && ({
                  ...current,
                  points: event.target.value,
                }))}
              />
            </label>
            <label>
              Next upgrade cost
              <input
                type="number"
                min="0"
                max="1000000000"
                step="1"
                required={Number(accountEditor.level) < account.maxLevel}
                disabled={Number(accountEditor.level) >= account.maxLevel}
                value={accountEditor.nextUpgradeCost}
                onChange={(event) => setAccountEditor((current) => current && ({
                  ...current,
                  nextUpgradeCost: event.target.value,
                }))}
              />
            </label>
            <div className="account-editor-actions">
              <button className="button button-gold" type="submit" disabled={savingAccount || savingHeroChanges}>
                {savingAccount ? 'Saving…' : 'Save account values'}
              </button>
              <span>{Number(accountEditor.level) >= account.maxLevel ? 'No next upgrade at max level.' : 'Upgrade cost rises by 2 after each level.'}</span>
            </div>
          </form>
        ) : (
          <div className="account-actions">
            <form className="add-points-form" onSubmit={(event) => void handleAddPoints(event)}>
              <label htmlFor="points-to-add">Add points</label>
              <div className="account-input-row">
                <input
                  id="points-to-add"
                  type="number"
                  min="1"
                  max="1000000"
                  step="1"
                  required
                  value={pointsToAdd}
                  onChange={(event) => setPointsToAdd(event.target.value)}
                  placeholder="Amount"
                />
                <button
                  className="button button-muted"
                  type="submit"
                  disabled={!account || savingAccount || savingHeroChanges}
                >
                  {savingAccount ? 'Saving…' : 'Add points'}
                </button>
              </div>
            </form>
            <div className="upgrade-action">
              <button
                className="button button-gold"
                type="button"
                disabled={
                  !account ||
                  account.nextUpgradeCost === null ||
                  account.points < account.nextUpgradeCost ||
                  savingAccount ||
                  savingHeroChanges
                }
                onClick={() => void upgradeAccount()}
              >
                {savingAccount
                  ? 'Saving…'
                  : !account
                    ? 'Loading account…'
                    : account.nextUpgradeCost === null
                      ? 'Maximum level reached'
                      : `Upgrade to level ${account.level + 1}`}
              </button>
              <span>
                {account?.nextUpgradeCost === null
                  ? 'No further upgrades available.'
                  : account
                    ? `Costs ${account.nextUpgradeCost} points; cost rises by 2 each level.`
                    : 'Loading account…'}
              </span>
            </div>
          </div>
        )}
        <p className="account-note">
          Unlocking a hero costs {account?.heroUnlockCost ?? 100} points. Locking a hero does not refund points.
        </p>
      </section>

      <details className="point-history completion-history history-disclosure" aria-labelledby="completion-history-title">
        <summary className="point-history-heading">
          <div>
            <p className="eyebrow">COLLECTION LEDGER</p>
            <h2 id="completion-history-title">Souvenir completion history</h2>
          </div>
          <span className="completion-history-summary-meta">
            {completionHistory.length} {completionHistory.length === 1 ? 'entry' : 'entries'}
            <span className="completion-history-chevron" aria-hidden="true">⌄</span>
          </span>
        </summary>
        {completionHistory.length === 0 ? (
          <p className="point-history-empty">Completion changes will appear here when you mark souvenirs collected or incomplete.</p>
        ) : (
          <div className="point-history-table-wrap">
            <table className="point-history-table completion-history-table">
              <thead>
                <tr>
                  {([
                    ['date', 'Date'],
                    ['souvenir', 'Souvenir'],
                    ['category', 'Category'],
                    ['status', 'Status'],
                  ] as const).map(([key, label]) => (
                    <th
                      key={key}
                      scope="col"
                      aria-sort={completionHistorySort.key === key
                        ? completionHistorySort.direction === 'asc' ? 'ascending' : 'descending'
                        : 'none'}
                    >
                      <button
                        className="history-sort-button"
                        type="button"
                        onClick={() => toggleCompletionHistorySort(key)}
                      >
                        {label}
                        <span aria-hidden="true">
                          {completionHistorySort.key === key
                            ? completionHistorySort.direction === 'asc' ? '↑' : '↓'
                            : '↕'}
                        </span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortedCompletionHistory.map((entry) => {
                  const name = typeof entry.details.name === 'string'
                    ? entry.details.name
                    : entry.entityId
                  const category = typeof entry.details.category === 'string'
                    ? entry.details.category
                    : 'Souvenir'
                  const souvenir = souvenirs.find((item) => item.id === entry.entityId)
                  const souvenirTooltip = [
                    souvenir?.description || 'No description available.',
                    souvenir?.summary ? `Summary: ${souvenir.summary}` : '',
                    `Heroes: ${souvenir?.heroes.map((hero) => hero.name).join(', ') || 'Unassigned'}`,
                    `Tags: ${souvenir?.tags.join(', ') || 'None'}`,
                  ].filter(Boolean).join('\n')
                  const completed = entry.action === 'marked_collected'
                  return (
                    <tr key={entry.id}>
                      <td>{formatTransactionDate(entry.createdAt)}</td>
                      <th scope="row">
                        <span className="history-souvenir-name" title={souvenirTooltip}>{name}</span>
                      </th>
                      <td>{category}</td>
                      <td>
                        <span className={`transaction-status${completed ? '' : ' is-reversed'}`}>
                          {completed ? 'Collected' : 'Incomplete'}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </details>

      <details className="point-history point-history-disclosure history-disclosure" aria-labelledby="point-history-title">
        <summary className="point-history-heading">
          <div>
            <p className="eyebrow">POINT LEDGER</p>
            <h2 id="point-history-title">Point history</h2>
          </div>
          <span className="completion-history-summary-meta">
            {pointTransactions.length} {pointTransactions.length === 1 ? 'entry' : 'entries'}
            <span className="completion-history-chevron" aria-hidden="true">⌄</span>
          </span>
        </summary>
        {pointTransactions.length === 0 ? (
          <p className="point-history-empty">Point changes will appear here as you add points, upgrade, or unlock heroes.</p>
        ) : (
          <div className="point-history-table-wrap">
            <table className="point-history-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Action</th>
                  <th scope="col">Points</th>
                  <th scope="col">Balance</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="visually-hidden">Reverse action</span></th>
                </tr>
              </thead>
              <tbody>
                {pointTransactions.map((transaction) => {
                  const actionLabel = {
                    points_added: 'Points added',
                    manual_adjustment: 'Manual adjustment',
                    upgrade: 'Level upgrade',
                    hero_unlock: 'Hero unlock',
                    session_removed: 'Session removed',
                    reversal: 'Reversal',
                  }[transaction.actionType]
                  const canReverse =
                    transaction.reversible &&
                    !transaction.reversed &&
                    reversingTransactionId === null &&
                    !savingAccount &&
                    !savingHeroChanges
                  return (
                    <tr key={transaction.id} className={transaction.reversed ? 'is-reversed' : ''}>
                      <td>{formatTransactionDate(transaction.createdAt)}</td>
                      <th scope="row">
                        <span className="transaction-action-label">{actionLabel}</span>
                        {transaction.description}
                      </th>
                      <td className={transaction.pointsDelta >= 0 ? 'points-added' : 'points-used'}>
                        {transaction.pointsDelta >= 0 ? '+' : '−'}{Math.abs(transaction.pointsDelta).toLocaleString()}
                      </td>
                      <td>{transaction.balanceAfter.toLocaleString()}</td>
                      <td>
                        <span className={`transaction-status${transaction.reversed ? ' is-reversed' : ''}`}>
                          {transaction.reversed ? 'Reversed' : transaction.actionType === 'reversal' ? 'Applied' : 'Active'}
                        </span>
                      </td>
                      <td>
                        {transaction.reversible && (
                          <button
                            className="button button-muted reverse-button"
                            type="button"
                            disabled={!canReverse}
                            onClick={() => void reversePointTransaction(transaction)}
                          >
                            {reversingTransactionId === transaction.id ? 'Reversing…' : transaction.reversed ? 'Reversed' : 'Reverse'}
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="point-history-note">
          Reversing a transaction restores its points and reverses its level or hero unlock state when that state has not changed since.
        </p>
      </details>

      <section className="progress-planner" aria-labelledby="progress-planner-title">
        <div className="progress-planner-heading">
          <div>
            <p className="eyebrow">PLAN YOUR PROGRESS</p>
            <h2 id="progress-planner-title">Points needed to finish</h2>
          </div>
          <p>Totals include remaining upgrade costs and locked heroes. Available points are subtracted once.</p>
        </div>
        <div className="progress-goal-grid">
          {progressGoals.map((goal) => (
            <article className="progress-goal-card" key={goal.id}>
              <h3>{goal.label}</h3>
              <strong>{goal.totalCost.toLocaleString()} <span>total points</span></strong>
              <p>{goal.pointsNeeded.toLocaleString()} more points needed after your current balance.</p>
            </article>
          ))}
        </div>
        <div className="game-planner">
          <div className="game-planner-heading">
            <h3>Points earned per game</h3>
            <p>Enter the rewards shown in your game; each estimate assumes every match has the same result.</p>
          </div>
          <form className="game-reward-form" onSubmit={(event) => void saveGameRewards(event)}>
            <label>
              Points per win
              <input
                type="number"
                min="0"
                max="1000000"
                step="1"
                required
                value={gameRewardDraft.pointsPerWin}
                onChange={(event) => setGameRewardDraft((current) => ({
                  ...current,
                  pointsPerWin: event.target.value,
                }))}
              />
            </label>
            <label>
              Points per loss
              <input
                type="number"
                min="0"
                max="1000000"
                step="1"
                required
                value={gameRewardDraft.pointsPerLoss}
                onChange={(event) => setGameRewardDraft((current) => ({
                  ...current,
                  pointsPerLoss: event.target.value,
                }))}
              />
            </label>
            <label>
              Average match time (minutes)
              <input
                type="number"
                min="0.1"
                max="300"
                step="0.1"
                required
                value={gameRewardDraft.averageMatchMinutes}
                onChange={(event) => setGameRewardDraft((current) => ({
                  ...current,
                  averageMatchMinutes: event.target.value,
                }))}
              />
            </label>
            <button className="button button-muted" type="submit" disabled={savingAccount || savingHeroChanges}>
              {savingAccount ? 'Saving…' : 'Save game estimates'}
            </button>
          </form>
          <div className="game-estimate-table-wrap">
            <table className="game-estimate-table">
              <thead>
                <tr>
                  <th scope="col">Goal</th>
                  <th scope="col">More points needed</th>
                  <th scope="col">Wins needed</th>
                  <th scope="col">Losses needed</th>
                  <th scope="col">Time if all wins</th>
                  <th scope="col">Time if all losses</th>
                </tr>
              </thead>
              <tbody>
                {progressGoals.map((goal) => (
                  <tr key={goal.id}>
                    <th scope="row">{goal.label}</th>
                    <td>{goal.pointsNeeded.toLocaleString()}</td>
                    <td>{displayGamesNeeded(goal.pointsNeeded, Number(gameRewardDraft.pointsPerWin), 'win')}</td>
                    <td>{displayGamesNeeded(goal.pointsNeeded, Number(gameRewardDraft.pointsPerLoss), 'loss')}</td>
                    <td>
                      {displayMatchTime(
                        goal.pointsNeeded,
                        Number(gameRewardDraft.pointsPerWin),
                        Number(gameRewardDraft.averageMatchMinutes),
                      )}
                    </td>
                    <td>
                      {displayMatchTime(
                        goal.pointsNeeded,
                        Number(gameRewardDraft.pointsPerLoss),
                        Number(gameRewardDraft.averageMatchMinutes),
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="game-reward-note">
            A reward of 0 means that outcome is not configured. Time estimates use the average match duration and exclude queue and loading time.
          </p>
        </div>
      </section>
        </div>
      </details>
      )}

      {route === 'souvenirs' && (
        <>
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
            const exclusivesComplete = heroExclusiveProgress.get(hero.id)?.isComplete ?? false
            return (
              <div className="hero-roster-card" key={hero.id}>
                <button
                  type="button"
                  className={`hero-filter-card${selectedHero === hero.id ? ' is-selected' : ''}${exclusivesComplete ? ' has-all-exclusives' : ''}${hero.completed ? ' has-completed-mark' : ''}`}
                  aria-pressed={selectedHero === hero.id}
                  onClick={() => setSelectedHero(hero.id)}
                >
                  {hero.completed && <span className="hero-completed-corner" aria-label="Completed" title="Completed" />}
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
                  {exclusivesComplete && (
                    <span className="hero-exclusive-complete">✓ All exclusives collected</span>
                  )}
                </button>
                <button
                  type="button"
                  className={`hero-unlock-toggle${unlocked ? ' is-unlocked' : ''}`}
                  aria-label={unlocked ? `Lock ${hero.name}` : `Unlock ${hero.name}`}
                  aria-pressed={unlocked}
                  disabled={savingHeroChanges || savingAccount}
                  onClick={() => toggleHeroUnlock(hero)}
                >
                  {unlocked ? 'Lock hero' : `Unlock · ${account?.heroUnlockCost ?? 100} pts`}
                </button>
                <button
                  type="button"
                  className={`hero-completed-toggle${hero.completed ? ' is-completed' : ''}`}
                  aria-pressed={hero.completed}
                  disabled={savingHeroCompletionId === hero.id || savingHeroChanges}
                  onClick={() => void toggleHeroCompleted(hero)}
                >
                  {hero.completed ? 'Completed' : 'Mark completed'}
                </button>
              </div>
            )
          })}
        </div>
        <div className="hero-filter-footer">
          <span>
            {pendingHeroUnlockCount === 0
              ? 'Hero lock changes are saved.'
              : `${pendingHeroUnlockCount} unsaved hero lock change${pendingHeroUnlockCount === 1 ? '' : 's'}${pendingHeroUnlockCost > 0 ? ` · ${pendingHeroUnlockCost} points required` : ''}`}
          </span>
          <button
            type="button"
            className="button button-gold hero-save-button"
            disabled={pendingHeroUnlockCount === 0 || savingHeroChanges || savingAccount}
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
            {displayedSouvenirs.length} {displayedSouvenirs.length === 1 ? 'result' : 'results'}
          </span>
          <button
            type="button"
            className={`group-toggle${groupByCategory ? ' is-active' : ''}`}
            aria-pressed={groupByCategory}
            onClick={() => setGroupByCategory((current) => !current)}
          >
            Group by primary category
          </button>
          <button
            type="button"
            className={`group-toggle${sortById ? ' is-active' : ''}`}
            aria-pressed={sortById}
            onClick={() => setSortById((current) => !current)}
          >
            Sort by ID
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

      <section className="souvenir-search" aria-label="Filter souvenirs by name">
        <label htmlFor="souvenir-name-filter">Filter by name</label>
        <div className="search-field">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            id="souvenir-name-filter"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search souvenirs..."
          />
          {query && (
            <button className="clear-search" type="button" onClick={() => setQuery('')} aria-label="Clear search">
              ×
            </button>
          )}
        </div>
      </section>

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
      ) : displayedSouvenirs.length === 0 ? (
        <div className="empty-state compact-empty">
          <h2>No matches found</h2>
          <p>Try another search or choose a different completion filter.</p>
        </div>
      ) : viewMode === 'table' ? (
        <div className="catalog-table-wrap">
          <table className="catalog-table">
            <thead>
              <tr>
                <th scope="col">Select</th>
                <th scope="col">Souvenir</th>
                <th scope="col">Category</th>
                <th scope="col">Heroes</th>
                <th scope="col">Status</th>
                <th scope="col">Priority</th>
              </tr>
            </thead>
            <tbody>
              {displayedSouvenirs.map((item) => (
                <tr key={item.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(item.id)}
                      onChange={() => toggleSelected(item.id)}
                      aria-label={`Select ${item.name}`}
                    />
                  </td>
                  <th scope="row">
                    <button type="button" onClick={() => setDetailItem(item)}>{item.name}</button>
                  </th>
                  <td>{item.primaryCategory || item.category || 'Uncategorized'}</td>
                  <td>{item.heroes.map((hero) => hero.name).join(', ') || 'Unassigned'}</td>
                  <td>{item.completed ? 'Collected' : 'To find'}</td>
                  <td>{itemMetadata[item.id]?.priority ?? 'none'}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
          {displayedSouvenirs.map(renderSouvenirCard)}
        </section>
      )}

        </>
      )}

      {route === 'path' && <SouvenirPath />}

      <footer className="page-footer">
        <span>Stored on this device · SQLite</span>
        <a href="/api/export?format=json" download onClick={(event) => exportLinkClick(event, '/api/export?format=json')}>Download JSON backup</a>
      </footer>

      {detailItem && (
        <div className="detail-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDetailItem(null)
        }}>
          <section className="detail-modal" role="dialog" aria-modal="true" aria-labelledby="detail-title">
            <button className="modal-close" type="button" aria-label="Close souvenir details" onClick={() => setDetailItem(null)}>×</button>
            <div className="detail-heading">
              <CatalogImage src={detailItem.iconUrl} className="detail-icon" fallback="✦" />
              <div><p className="eyebrow">{detailItem.primaryCategory || detailItem.category}</p><h2 id="detail-title">{detailItem.name}</h2></div>
            </div>
            <p>{detailItem.description || 'No description available.'}</p>
            {detailItem.summary && <p className="detail-summary">{detailItem.summary}</p>}
            <div className="detail-badges"><span>{detailItem.completed ? 'Collected' : 'To find'}</span><span>{detailItem.poolType === 'hero_exclusive' ? 'Hero exclusive' : 'Shared'}</span></div>
            <dl className="detail-facts">
              <div><dt>Heroes</dt><dd>{detailItem.heroes.map((hero) => hero.name).join(', ') || 'Unassigned'}</dd></div>
              <div><dt>Tags</dt><dd>{detailItem.tags.join(', ') || 'None'}</dd></div>
              <div><dt>Collected</dt><dd>{formatCollectedAt(detailItem.collectedAt) ?? 'Not yet'}</dd></div>
              <div><dt>Chapter</dt><dd>{detailItem.chapter ?? 'Not specified'}</dd></div>
              <div><dt>Cooldown</dt><dd>{detailItem.cooldown === null || detailItem.cooldown === undefined ? 'None' : `${detailItem.cooldown}s`}</dd></div>
              <div><dt>Augments</dt><dd>{detailItem.augmentIds?.join(', ') || 'None'}</dd></div>
            </dl>
            <div className="detail-controls">
              <label><input type="checkbox" checked={itemMetadata[detailItem.id]?.wishlist ?? false} onChange={(event) => updateDetailMeta({ wishlist: event.target.checked })} />Wishlist</label>
              <label>Priority<select value={itemMetadata[detailItem.id]?.priority ?? 'none'} onChange={(event) => updateDetailMeta({ priority: event.target.value })}><option value="none">None</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
              <label>Group<input value={itemMetadata[detailItem.id]?.group ?? ''} onChange={(event) => updateDetailMeta({ group: event.target.value })} /></label>
              <label className="detail-notes">Notes<textarea value={itemMetadata[detailItem.id]?.notes ?? ''} onChange={(event) => updateDetailMeta({ notes: event.target.value })} /></label>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

export default App
