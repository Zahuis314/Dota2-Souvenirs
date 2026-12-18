import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { apiRequest, csvCell, downloadText, usePersistentState } from './collectionStorage'
import type { Account, Hero, PointTransaction, Souvenir } from './types'
import type { AppRoute } from './routes'

const SESSIONS_PER_PAGE = 10

type ViewMode = 'cards' | 'compact' | 'table'
type SortMode = 'name' | 'category' | 'completion' | 'priority'
type Priority = 'none' | 'low' | 'medium' | 'high'
type Profile = { id: string; name: string; active: boolean }
type ItemMeta = { wishlist: boolean; priority: Priority; notes: string; group: string }
type HeroMeta = { heroId: string; group: string; notes: string }
type FilterPreset = { id: string; name: string; filters: AdvancedFilters }
type SessionLog = {
  id: string
  createdAt: string
  outcome: 'win' | 'loss'
  minutes: number
  points: number
  difficulty: number
  note: string
  heroId: string
  heroName: string
  souvenirIds: string[]
  souvenirNames: string[]
}
type RuleProfile = { id: string; name: string; win: number; loss: number; minutes: number }
type Snapshot = {
  id: string
  createdAt: string
  level: number
  points: number
  nextUpgradeCost: number | null
  completed: number
  total: number
}
type ServerSession = {
  id: string
  startedAt: string
  durationMinutes: number
  pointsEarned: number
  difficulty: number
  result: string
  notes: string
  heroId: string | null
  heroName: string | null
  souvenirs: { id: string; name: string }[]
}
type ServerSnapshot = {
  id: string
  capturedAt: string
  level: number
  points: number
  nextUpgradeCost: number | null
  metadata: { completed?: number; total?: number }
}
type ServerRuleProfile = {
  id: string
  name: string
  pointsPerWin: number
  pointsPerLoss: number
  averageMatchMinutes: number
}
type UiPreferences = {
  theme: 'dark' | 'light' | 'contrast'
  compact: boolean
  reducedMotion: boolean
  largeText: boolean
  notifications: boolean
}
type AdvancedFilters = {
  query: string
  status: 'all' | 'completed' | 'incomplete'
  availability: 'all' | 'exclusive' | 'shared'
  hero: string
  category: string
  tag: string
  wishlist: 'all' | 'yes' | 'no'
  priority: Priority | 'all'
  collectedFrom: string
  collectedTo: string
  chapter: string
  cooldown: 'all' | 'none' | 'short' | 'long'
  collectionAge: 'all' | 'recent' | 'never'
  sort: SortMode
}

const EMPTY_FILTERS: AdvancedFilters = {
  query: '',
  status: 'all',
  availability: 'all',
  hero: '',
  category: '',
  tag: '',
  wishlist: 'all',
  priority: 'all',
  collectedFrom: '',
  collectedTo: '',
  chapter: '',
  cooldown: 'all',
  collectionAge: 'all',
  sort: 'name',
}

const DEFAULT_PREFS: UiPreferences = {
  theme: 'dark',
  compact: false,
  reducedMotion: false,
  largeText: false,
  notifications: true,
}

const priorityRank: Record<Priority, number> = { none: 0, low: 1, medium: 2, high: 3 }
const RECENT_CUTOFF = Date.now() - 7 * 24 * 60 * 60 * 1000

function durationFrom(minutes: string, seconds: string) {
  const wholeMinutes = Number(minutes)
  const wholeSeconds = Number(seconds)
  return Number.isInteger(wholeMinutes) && wholeMinutes >= 0 && Number.isInteger(wholeSeconds) && wholeSeconds >= 0 && wholeSeconds < 60
    ? wholeMinutes + wholeSeconds / 60
    : NaN
}

function formatDuration(minutes: number) {
  const totalSeconds = Math.round(minutes * 60)
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
}

function toLocalInputValue(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function startForMinutes(minutes: number) {
  return toLocalInputValue(new Date(Date.now() - minutes * 60000))
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function readFile(file: File) {
  return file.text()
}

export default function CollectionTools({
  page,
  souvenirs,
  heroes,
  account,
  transactions,
  baseItems,
  onVisibleChange,
  onViewModeChange,
  selectedIds,
  onToggleSelected,
  onOpenDetail,
  onBulkCompletion,
  onNotify,
  onAccountRefresh,
}: {
  page: AppRoute
  souvenirs: Souvenir[]
  heroes: Hero[]
  account: Account | null
  transactions: PointTransaction[]
  baseItems: Souvenir[]
  onVisibleChange: (items: Souvenir[]) => void
  onViewModeChange: (mode: ViewMode) => void
  selectedIds: Set<string>
  onToggleSelected: (id: string) => void
  onOpenDetail: (item: Souvenir) => void
  onBulkCompletion: (completed: boolean) => void
  onNotify: (message: string) => void
  onAccountRefresh: () => void
}) {
  const [metadata, setMetadata] = usePersistentState<Record<string, ItemMeta>>('ledger:item-meta', {})
  const [heroMetadata, setHeroMetadata] = useState<Record<string, HeroMeta>>({})
  const [presets, setPresets] = usePersistentState<FilterPreset[]>('ledger:filter-presets', [])
  const [sessions, setSessions] = usePersistentState<SessionLog[]>('ledger:sessions', [])
  const [ruleProfiles, setRuleProfiles] = usePersistentState<RuleProfile[]>('ledger:profiles', [])
  const [snapshots, setSnapshots] = usePersistentState<Snapshot[]>('ledger:snapshots', [])
  const [preferences, setPreferences] = usePersistentState<UiPreferences>('ledger:preferences', DEFAULT_PREFS)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [accountProfileDraft, setAccountProfileDraft] = useState({ id: '', name: '' })
  const [filters, setFilters] = usePersistentState<AdvancedFilters>('ledger:advanced-filters', EMPTY_FILTERS)
  const [viewMode, setViewMode] = usePersistentState<ViewMode>('ledger:view-mode', 'cards')
  const [selectedPanel, setActivePanel] = useState('overview')
  const [presetName, setPresetName] = useState('')
  const [sessionDraft, setSessionDraft] = useState({
    outcome: 'win' as 'win' | 'loss',
    minutes: '40',
    seconds: '0',
    startedAt: startForMinutes(40),
    points: '0',
    difficulty: '1',
    note: '',
    heroId: '',
    souvenirIds: [] as string[],
  })
  const [souvenirSearch, setSouvenirSearch] = useState('')
  const toggleSessionSouvenir = (id: string) => setSessionDraft((current) => ({
    ...current,
    souvenirIds: current.souvenirIds.includes(id)
      ? current.souvenirIds.filter((value) => value !== id)
      : [...current.souvenirIds, id],
  }))
  const souvenirById = useMemo(() => new Map(souvenirs.map((item) => [item.id, item])), [souvenirs])
  const souvenirFitsHero = (item: Souvenir, heroId: string) => !heroId || item.heroes.some((hero) => hero.id === heroId)
  const selectedSouvenirs = sessionDraft.souvenirIds
    .map((id) => souvenirById.get(id))
    .filter((item): item is Souvenir => Boolean(item))
  const souvenirColumns = useMemo(() => {
    const query = souvenirSearch.trim().toLowerCase()
    const selectedSet = new Set(sessionDraft.souvenirIds)
    const matches = souvenirs.filter((item) => souvenirFitsHero(item, sessionDraft.heroId) && (!query || item.name.toLowerCase().includes(query)))
    const sortRows = (rows: Souvenir[]) => [...rows].sort((a, b) =>
      Number(selectedSet.has(b.id)) - Number(selectedSet.has(a.id)) || a.name.localeCompare(b.name))
    return [
      { title: 'Collected', tone: 'collected', items: sortRows(matches.filter((item) => item.completed)) },
      { title: 'Still needed', tone: 'needed', items: sortRows(matches.filter((item) => !item.completed)) },
    ]
  }, [souvenirs, souvenirSearch, sessionDraft.souvenirIds, sessionDraft.heroId])
  const [profileDraft, setProfileDraft] = useState({ name: '', win: '0', loss: '0', minutes: '40' })
  const [sessionPage, setSessionPage] = useState(1)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [historyFilter, setHistoryFilter] = useState('all')
  const [historyDirection, setHistoryDirection] = useState('all')
  const [historySearch, setHistorySearch] = useState('')
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [selectedGroup, setSelectedGroup] = useState('')
  const [dataMessage, setDataMessage] = useState('')
  const [preview, setPreview] = useState<{ count: number; sample: string[] } | null>(null)
  const [previewSource, setPreviewSource] = useState<{ source: string; format: 'json' | 'csv' } | null>(null)
  const [importResolution, setImportResolution] = useState<'skip' | 'overwrite' | 'merge'>('skip')
  const [catalogDiff, setCatalogDiff] = useState<{ added: number; removed: number; changed: number } | null>(null)
  const [integrity, setIntegrity] = useState<string[]>([])

  const metaFor = useCallback((id: string): ItemMeta => metadata[id] ?? {
    wishlist: false,
    priority: 'none',
    notes: '',
    group: '',
  }, [metadata])

  const updateMeta = (id: string, patch: Partial<ItemMeta>) => {
    setMetadata((current) => ({ ...current, [id]: { ...metaFor(id), ...patch } }))
    const next = { ...metaFor(id), ...patch }
    void apiRequest(`/api/souvenirs/${encodeURIComponent(id)}/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wishlist: next.wishlist,
        priority: priorityRank[next.priority],
        notes: next.notes,
        group: next.group,
      }),
    }).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save souvenir preferences.'))
  }

  const updateHeroMeta = (heroId: string, patch: Partial<HeroMeta>) => {
    const current = heroMetadata[heroId] ?? { heroId, group: '', notes: '' }
    const next = { ...current, ...patch }
    setHeroMetadata((values) => ({ ...values, [heroId]: next }))
    void apiRequest(`/api/heroes/${encodeURIComponent(heroId)}/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ group: next.group, notes: next.notes }),
    }).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save hero preferences.'))
  }

  useEffect(() => {
    let active = true
    Promise.all([
      apiRequest<Profile[]>('/api/profiles'),
      apiRequest<Array<{ souvenirId: string; wishlist: boolean; priority: number; notes: string; group: string }>>('/api/preferences'),
      apiRequest<ServerSession[]>('/api/sessions'),
      apiRequest<ServerSnapshot[]>('/api/account/snapshots'),
      apiRequest<FilterPreset[]>('/api/filter-presets'),
      apiRequest<ServerRuleProfile[]>('/api/point-rule-profiles'),
      apiRequest<{ preferences: UiPreferences }>('/api/ui-preferences'),
      apiRequest<HeroMeta[]>('/api/heroes/preferences'),
    ]).then(([serverProfiles, serverPreferences, serverSessions, serverSnapshots, serverPresets, serverRuleProfiles, serverUi, serverHeroPreferences]) => {
      if (!active) return
      setProfiles(serverProfiles)
      setMetadata(Object.fromEntries(serverPreferences.map((item) => [item.souvenirId, {
        wishlist: item.wishlist,
        priority: (['none', 'low', 'medium', 'high'] as const)[Math.min(item.priority, 3)],
        notes: item.notes,
        group: item.group,
      }])))
      setSessions(serverSessions.map((session) => ({
        id: session.id,
        createdAt: session.startedAt,
        outcome: session.result === 'loss' ? 'loss' : 'win',
        minutes: session.durationMinutes,
        points: session.pointsEarned,
        difficulty: session.difficulty,
        note: session.notes,
        heroId: session.heroId ?? '',
        heroName: session.heroName ?? '',
        souvenirIds: session.souvenirs.map((souvenir) => souvenir.id),
        souvenirNames: session.souvenirs.map((souvenir) => souvenir.name),
      })))
      setSnapshots(serverSnapshots.map((snapshot) => ({
        id: snapshot.id,
        createdAt: snapshot.capturedAt,
        level: snapshot.level,
        points: snapshot.points,
        nextUpgradeCost: snapshot.nextUpgradeCost,
        completed: snapshot.metadata.completed ?? 0,
        total: snapshot.metadata.total ?? 0,
      })))
      setPresets(serverPresets)
      setHeroMetadata(Object.fromEntries(serverHeroPreferences.map((item) => [item.heroId, item])))
      setRuleProfiles(serverRuleProfiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        win: profile.pointsPerWin,
        loss: profile.pointsPerLoss,
        minutes: profile.averageMatchMinutes,
      })))
      if (serverUi.preferences.theme) setPreferences(serverUi.preferences)
    }).catch((error: unknown) => {
      if (active) setDataMessage(error instanceof Error ? error.message : 'Could not load saved collection data.')
    })
    return () => {
      active = false
    }
  }, [setMetadata, setPreferences, setPresets, setRuleProfiles, setSessions, setSnapshots])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = preferences.theme
    root.dataset.compact = String(preferences.compact)
    root.dataset.reducedMotion = String(preferences.reducedMotion)
    root.dataset.largeText = String(preferences.largeText)
  }, [preferences])

  useEffect(() => {
    onViewModeChange(viewMode)
  }, [onViewModeChange, viewMode])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.matches('input, textarea, select')) return
      if (event.key === '/') {
        event.preventDefault()
        document.querySelector<HTMLInputElement>('#advanced-search')?.focus()
      } else if (event.key.toLowerCase() === 'b') {
        setActivePanel('overview')
      } else if (event.key.toLowerCase() === 'n') {
        setActivePanel('sessions')
      } else if (event.key === 'Escape') {
        setCompareIds([])
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const categories = useMemo(() => [...new Set(souvenirs.map((item) => item.primaryCategory || item.category))]
    .filter(Boolean).sort(), [souvenirs])
  const tags = useMemo(() => [...new Set(souvenirs.flatMap((item) => item.tags))].sort(), [souvenirs])
  const groups = useMemo(() => [...new Set([
    ...Object.values(metadata).map((item) => item.group),
    ...Object.values(heroMetadata).map((item) => item.group),
  ].filter(Boolean))].sort(), [heroMetadata, metadata])

  const advancedItems = useMemo(() => {
    const normalized = filters.query.trim().toLocaleLowerCase()
    const items = baseItems.filter((item) => {
      const meta = metaFor(item.id)
      if (filters.status !== 'all' && item.completed !== (filters.status === 'completed')) return false
      if (filters.availability !== 'all' && (
        filters.availability === 'exclusive'
          ? item.poolType !== 'hero_exclusive'
          : item.poolType === 'hero_exclusive'
      )) return false
      if (filters.hero && !item.heroes.some((hero) => hero.id === filters.hero)) return false
      if (filters.category && (item.primaryCategory || item.category) !== filters.category) return false
      if (filters.tag && !item.tags.includes(filters.tag)) return false
      if (filters.wishlist !== 'all' && meta.wishlist !== (filters.wishlist === 'yes')) return false
      if (filters.priority !== 'all' && meta.priority !== filters.priority) return false
      if (filters.collectedFrom && (!item.collectedAt || item.collectedAt < filters.collectedFrom)) return false
      if (filters.collectedTo && (!item.collectedAt || item.collectedAt.slice(0, 10) > filters.collectedTo)) return false
      if (filters.chapter && String(item.chapter ?? '') !== filters.chapter) return false
      if (filters.cooldown !== 'all') {
        const cooldown = item.cooldown
        if (filters.cooldown === 'none' && cooldown !== null && cooldown !== undefined) return false
        if (filters.cooldown === 'short' && (cooldown === null || cooldown === undefined || cooldown > 60)) return false
        if (filters.cooldown === 'long' && (cooldown === null || cooldown === undefined || cooldown <= 60)) return false
      }
      if (filters.collectionAge === 'never' && item.collectedAt) return false
      if (filters.collectionAge === 'recent') {
        if (!item.collectedAt || Date.parse(item.collectedAt) < RECENT_CUTOFF) return false
      }
      if (normalized && !`${item.name} ${item.description} ${item.category} ${item.tags.join(' ')} ${meta.notes} ${item.heroes.map((hero) => hero.name).join(' ')}`
        .toLocaleLowerCase().includes(normalized)) return false
      return true
    })
    return [...items].sort((left, right) => {
      if (filters.sort === 'category') return (left.primaryCategory || left.category).localeCompare(right.primaryCategory || right.category)
      if (filters.sort === 'completion') return Number(left.completed) - Number(right.completed)
      if (filters.sort === 'priority') return priorityRank[metaFor(right.id).priority] - priorityRank[metaFor(left.id).priority]
      return left.name.localeCompare(right.name)
    })
  }, [baseItems, filters, metaFor])

  useEffect(() => {
    onVisibleChange(advancedItems)
  }, [advancedItems, onVisibleChange])

  const completed = souvenirs.filter((item) => item.completed).length
  const completionPercent = souvenirs.length ? Math.round(completed / souvenirs.length * 100) : 0
  const wishlisted = Object.values(metadata).filter((item) => item.wishlist).length
  const heroProgress = heroes.map((hero) => {
    const exclusive = souvenirs.filter((item) => item.poolType === 'hero_exclusive' && item.heroes.some((entry) => entry.id === hero.id))
    return {
      hero,
      total: exclusive.length,
      completed: exclusive.filter((item) => item.completed).length,
    }
  })
  const recommendations = souvenirs
    .filter((item) => !item.completed && item.heroes.some((hero) => hero.unlocked))
    .sort((left, right) => priorityRank[metaFor(right.id).priority] - priorityRank[metaFor(left.id).priority])
    .slice(0, 6)
  const unlockPlan = heroes
    .filter((hero) => !hero.unlocked)
    .map((hero) => ({
      hero,
      missing: souvenirs.filter((item) => item.poolType === 'hero_exclusive'
        && !item.completed && item.heroes.some((entry) => entry.id === hero.id)).length,
    }))
    .sort((left, right) => right.missing - left.missing || left.hero.name.localeCompare(right.hero.name))
    .slice(0, 8)
  const selectedItems = souvenirs.filter((item) => selectedIds.has(item.id))
  const compareItems = heroes.filter((hero) => compareIds.includes(hero.id))
  const filteredTransactions = transactions.filter((item) =>
    (historyFilter === 'all' || item.actionType === historyFilter)
    && (historyDirection === 'all' || (historyDirection === 'gain' ? item.pointsDelta >= 0 : item.pointsDelta < 0))
    && (!historySearch || `${item.description} ${item.actionType}`.toLocaleLowerCase().includes(historySearch.toLocaleLowerCase())),
  )
  const sessionPageCount = Math.max(1, Math.ceil(sessions.length / SESSIONS_PER_PAGE))
  const currentSessionPage = Math.min(sessionPage, sessionPageCount)
  const visibleSessions = sessions.slice((currentSessionPage - 1) * SESSIONS_PER_PAGE, currentSessionPage * SESSIONS_PER_PAGE)
  const winSessions = sessions.filter((session) => session.outcome === 'win')
  const lossSessions = sessions.filter((session) => session.outcome === 'loss')
  const derivedRewards = {
    win: winSessions.length
      ? Math.round(winSessions.reduce((sum, session) => sum + session.points, 0) / winSessions.length)
      : 0,
    loss: lossSessions.length
      ? Math.round(lossSessions.reduce((sum, session) => sum + session.points, 0) / lossSessions.length)
      : 0,
    minutes: sessions.length
      ? Math.round(sessions.reduce((sum, session) => sum + session.minutes, 0) / sessions.length)
      : 0,
  }
  const nextUpgradePoints = account ? Math.max(0, (account.nextUpgradeCost ?? 0) - account.points) : 0
  const projection = account
    ? {
        wins: Math.ceil(nextUpgradePoints / Math.max(1, account.pointsPerWin)),
        losses: Math.ceil(nextUpgradePoints / Math.max(1, account.pointsPerLoss)),
        minutes: Math.ceil(nextUpgradePoints / Math.max(1, account.pointsPerWin)) * account.averageMatchMinutes,
      }
    : { wins: 0, losses: 0, minutes: 0 }
  const applyPreset = (preset: FilterPreset) => setFilters(preset.filters)
  const savePreset = () => {
    if (!presetName.trim()) return
    const preset = { id: crypto.randomUUID(), name: presetName.trim(), filters }
    setPresets((current) => [...current, preset])
    void apiRequest('/api/filter-presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preset),
    }).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save the preset.'))
    setPresetName('')
  }
  const resetSessionDraft = () => {
    setEditingSessionId(null)
    setSessionDraft({
      outcome: 'win',
      minutes: '40',
      seconds: '0',
      startedAt: startForMinutes(40),
      points: '0',
      difficulty: '1',
      note: '',
      heroId: '',
      souvenirIds: [],
    })
  }
  const logSession = (event: FormEvent) => {
    event.preventDefault()
    if (editingSessionId) {
      void saveSessionEdit(editingSessionId)
      return
    }
    const minutes = durationFrom(sessionDraft.minutes, sessionDraft.seconds)
    const points = Number(sessionDraft.points)
    const difficulty = Number(sessionDraft.difficulty)
    const startedAt = new Date(sessionDraft.startedAt)
    if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isSafeInteger(points) || points < 0 || !Number.isSafeInteger(difficulty) || difficulty < 1 || Number.isNaN(startedAt.getTime()) || !account) return
    const entry: SessionLog = {
      id: crypto.randomUUID(),
      createdAt: startedAt.toISOString(),
      outcome: sessionDraft.outcome,
      minutes,
      points,
      difficulty,
      note: sessionDraft.note,
      heroId: sessionDraft.heroId,
      heroName: heroes.find((hero) => hero.id === sessionDraft.heroId)?.name ?? '',
      souvenirIds: sessionDraft.souvenirIds,
      souvenirNames: sessionDraft.souvenirIds.map((id) => souvenirs.find((item) => item.id === id)?.name ?? id),
    }
    setSessions((current) => [entry, ...current])
    void apiRequest('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: entry.id,
        startedAt: entry.createdAt,
        durationMinutes: entry.minutes,
        pointsEarned: entry.points,
        difficulty: entry.difficulty,
        result: entry.outcome,
        notes: entry.note,
        heroId: entry.heroId || null,
        souvenirIds: entry.souvenirIds,
      }),
    }).then(() => onAccountRefresh())
      .catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save the session.'))
    onNotify(`Session logged: ${points} points earned`)
    setSessionDraft((current) => ({ ...current, startedAt: startForMinutes(durationFrom(current.minutes, current.seconds)), points: '0', note: '', souvenirIds: [] }))
  }
  const startEditSession = (session: SessionLog) => {
    const wholeSeconds = Math.round(session.minutes * 60)
    setEditingSessionId(session.id)
    setSessionDraft({
      outcome: session.outcome,
      minutes: String(Math.floor(wholeSeconds / 60)),
      seconds: String(wholeSeconds % 60),
      startedAt: toLocalInputValue(new Date(session.createdAt)),
      points: String(session.points),
      difficulty: String(session.difficulty),
      note: session.note,
      heroId: session.heroId,
      souvenirIds: session.souvenirIds,
    })
    document.getElementById('session-log-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const saveSessionEdit = async (sessionId: string) => {
    const session = sessions.find((item) => item.id === sessionId)
    const minutes = durationFrom(sessionDraft.minutes, sessionDraft.seconds)
    const points = Number(sessionDraft.points)
    const difficulty = Number(sessionDraft.difficulty)
    const startedAt = new Date(sessionDraft.startedAt)
    if (!session || !Number.isFinite(minutes) || minutes <= 0 || !Number.isSafeInteger(points) || points < 0 || !Number.isSafeInteger(difficulty) || difficulty < 1 || Number.isNaN(startedAt.getTime())) return
    const heroName = heroes.find((hero) => hero.id === sessionDraft.heroId)?.name ?? ''
    const souvenirNames = sessionDraft.souvenirIds.map((id) => souvenirs.find((item) => item.id === id)?.name ?? id)
    try {
      await apiRequest(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startedAt: startedAt.toISOString(),
          durationMinutes: minutes,
          pointsEarned: points,
          difficulty,
          result: sessionDraft.outcome,
          notes: sessionDraft.note,
          heroId: sessionDraft.heroId || null,
          souvenirIds: sessionDraft.souvenirIds,
        }),
      })
      setSessions((current) => current.map((item) => item.id === session.id ? {
        ...item,
        createdAt: startedAt.toISOString(),
        outcome: sessionDraft.outcome,
        minutes,
        points,
        difficulty,
        note: sessionDraft.note,
        heroId: sessionDraft.heroId,
        heroName,
        souvenirIds: sessionDraft.souvenirIds,
        souvenirNames,
      } : item))
      resetSessionDraft()
      onAccountRefresh()
      setDataMessage('Session updated.')
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Could not update the session.')
    }
  }
  const removeSession = async (session: SessionLog) => {
    if (!window.confirm(`Remove this ${session.outcome} session and subtract ${session.points} points?`)) return
    try {
      const result = await apiRequest<{ pointsRemoved: number; balanceAfter: number }>(
        `/api/sessions/${encodeURIComponent(session.id)}`,
        { method: 'DELETE' },
      )
      setSessions((current) => current.filter((item) => item.id !== session.id))
      onAccountRefresh()
      setDataMessage(`Session removed; ${result.pointsRemoved} points subtracted.`)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Could not remove the session.')
    }
  }
  const saveProfile = (event: FormEvent) => {
    event.preventDefault()
    const win = Number(profileDraft.win)
    const loss = Number(profileDraft.loss)
    const minutes = Number(profileDraft.minutes)
    if (!profileDraft.name.trim() || !Number.isFinite(win) || !Number.isFinite(loss) || !Number.isFinite(minutes)) return
    const profile: RuleProfile = { id: crypto.randomUUID(), name: profileDraft.name.trim(), win, loss, minutes }
    setRuleProfiles((current) => [...current, profile])
    void apiRequest('/api/point-rule-profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: profile.id,
        name: profile.name,
        pointsPerWin: profile.win,
        pointsPerLoss: profile.loss,
        averageMatchMinutes: profile.minutes,
      }),
    }).then(() => apiRequest('/api/account/game-rewards', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pointsPerWin: win, pointsPerLoss: loss, averageMatchMinutes: minutes }),
    })).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save the rule profile.'))
    setProfileDraft({ name: '', win: '0', loss: '0', minutes: '40' })
  }
  const applyDerivedRewards = () => {
    if (!sessions.length) {
      setDataMessage('Log at least one session before deriving rewards.')
      return
    }
    void apiRequest('/api/account/game-rewards', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pointsPerWin: derivedRewards.win,
        pointsPerLoss: derivedRewards.loss,
        averageMatchMinutes: Math.max(0.1, derivedRewards.minutes),
      }),
    }).then(() => setDataMessage('Derived game rewards applied.'))
      .catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not apply derived rewards.'))
  }
  const exportHistory = () => {
    const rows = ['Date,Action,Points,Balance,Description', ...filteredTransactions.map((item) =>
      [item.createdAt, item.actionType, item.pointsDelta, item.balanceAfter, item.description].map(csvCell).join(','))]
    downloadText('point-history.csv', rows.join('\n'), 'text/csv')
  }
  const createSnapshot = () => {
    const snapshot = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      level: account?.level ?? 0,
      points: account?.points ?? 0,
      nextUpgradeCost: account?.nextUpgradeCost ?? null,
      completed,
      total: souvenirs.length,
    }
    setSnapshots((current) => [...current, snapshot])
    void apiRequest('/api/account/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: snapshot.id,
        capturedAt: snapshot.createdAt,
        level: snapshot.level,
        points: snapshot.points,
        nextUpgradeCost: snapshot.nextUpgradeCost,
        metadata: { completed: snapshot.completed, total: snapshot.total },
      }),
    }).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save the snapshot.'))
  }
  const restoreSnapshot = (snapshot: Snapshot) => {
    void apiRequest('/api/account', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: snapshot.level,
        points: snapshot.points,
        nextUpgradeCost: snapshot.nextUpgradeCost,
      }),
    }).then(() => {
      setDataMessage(`Restored point balance from ${formatDate(snapshot.createdAt)}.`)
      onAccountRefresh()
    }).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not restore snapshot.'))
  }
  const createAccountProfile = async (event: FormEvent) => {
    event.preventDefault()
    if (!accountProfileDraft.id.trim() || !accountProfileDraft.name.trim()) return
    try {
      const profile = await apiRequest<Profile>('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(accountProfileDraft),
      })
      setProfiles((current) => [...current, profile])
      setAccountProfileDraft({ id: '', name: '' })
      setDataMessage(`Created profile "${profile.name}".`)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Could not create the profile.')
    }
  }
  const activateAccountProfile = async (profile: Profile) => {
    try {
      const active = await apiRequest<Profile>(`/api/profiles/${encodeURIComponent(profile.id)}/active`, { method: 'PUT' })
      setProfiles((current) => current.map((item) => ({ ...item, active: item.id === active.id })))
      setDataMessage(`Switched to "${active.name}".`)
      window.location.reload()
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Could not switch profiles.')
    }
  }
  const deleteAccountProfile = async (profile: Profile) => {
    if (profile.active) {
      setDataMessage('The active profile cannot be deleted. Switch profiles first.')
      return
    }
    try {
      await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}`, { method: 'DELETE' })
      setProfiles((current) => current.filter((item) => item.id !== profile.id))
      setDataMessage(`Deleted profile "${profile.name}".`)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Could not delete the profile.')
    }
  }
  const saveUiPreferences = () => {
    void apiRequest('/api/ui-preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preferences),
    }).then(() => {
      setDataMessage('Preferences saved.')
      if (preferences.notifications && 'Notification' in window) void Notification.requestPermission()
    }).catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not save preferences.'))
  }
  const runMaintenance = async (path: string, message: string) => {
    try {
      await apiRequest(path, { method: 'POST' })
      setDataMessage(message)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Maintenance failed.')
    }
  }
  const downloadShareSnapshot = async () => {
    try {
      const snapshot = await apiRequest<unknown>('/api/share')
      downloadText('souvenir-ledger-share.json', JSON.stringify(snapshot, null, 2))
      setDataMessage('Share snapshot downloaded.')
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Could not create the share snapshot.')
    }
  }
  const handlePreview = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await readFile(file)
      const format = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json'
      const result = await apiRequest<{ entries: Array<{ id: string }>; counts: Record<string, number> }>(
        `/api/import/preview?format=${format}`,
        { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: text },
      )
      setPreview({
        count: result.entries.length,
        sample: result.entries.slice(0, 5).map((entry) => `${entry.id} (${result.counts.create ? 'preview' : 'entry'})`),
      })
      setPreviewSource({ source: text, format })
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Preview failed.')
    }
  }
  const applyPreview = async () => {
    if (!previewSource) return
    try {
      const result = await apiRequest<{ created: number; updated: number; skipped: number; total: number }>(
        '/api/import/apply',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...previewSource, resolution: importResolution }),
        },
      )
      setDataMessage(`Import complete: ${result.created} added, ${result.updated} updated, ${result.skipped} skipped.`)
      setPreview(null)
      setPreviewSource(null)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Import failed.')
    }
  }
  const handleCatalogDiff = async () => {
    try {
      const result = await apiRequest<{ counts: { added: number; removed: number; changed: number } }>('/api/catalog/diff')
      setCatalogDiff(result.counts)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Catalog diff failed.')
    }
  }
  const applyCatalogUpdate = async () => {
    try {
      const result = await apiRequest<{ souvenirCount: number; heroCount: number }>('/api/catalog/apply', { method: 'POST' })
      setDataMessage(`Catalog updated: ${result.souvenirCount} souvenirs and ${result.heroCount} heroes.`)
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Catalog update failed.')
    }
  }
  const validateData = async () => {
    try {
      const result = await apiRequest<{ valid: boolean; issues: Array<{ message: string }> }>('/api/catalog/validation')
      setIntegrity(result.valid ? [] : result.issues.map((issue) => issue.message))
      const database = await apiRequest<{ ok: boolean; integrity: string[] }>('/api/database/integrity')
      if (!database.ok) setIntegrity((current) => [...current, ...database.integrity])
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Validation failed.')
    }
  }
  const backup = async () => {
    try {
      const value = await apiRequest<unknown>('/api/backup')
      downloadText('souvenir-ledger-backup.json', JSON.stringify(value, null, 2))
      setDataMessage('Full database backup downloaded.')
    } catch (error) {
      setDataMessage(error instanceof Error ? error.message : 'Backup failed.')
    }
  }
  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const backupData = JSON.parse(await readFile(file)) as Record<string, unknown>
      await apiRequest('/api/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(backupData),
      })
      setDataMessage('Database backup restored. Reload the page to apply all restored data.')
    } catch {
      setDataMessage('The selected backup is not valid JSON.')
    }
  }

  const workspacePanels: ReadonlyArray<readonly [string, string]> = [
    ['overview', 'Dashboard'],
    ['search', 'Search'],
    ['heroes', 'Heroes'],
    ['sessions', 'Sessions'],
    ['points', 'Points'],
  ]
  const settingsPanels: ReadonlyArray<readonly [string, string]> = [
    ['preferences', 'Preferences'],
    ['data', 'Data tools'],
  ]
  const panels = page === 'settings' ? settingsPanels : workspacePanels
  const activePanel = panels.some(([id]) => id === selectedPanel) ? selectedPanel : panels[0][0]

  if (page === 'souvenirs' || page === 'path') return null

  return (
    <section className="power-tools" aria-label="Collection management tools">
      <div className="power-tools-heading">
        <div>
          <p className="eyebrow">{page === 'settings' ? 'SETTINGS' : 'COLLECTION WORKSPACE'}</p>
          <h2>{page === 'settings' ? 'Preferences and data tools' : 'Plan, filter, and maintain your ledger'}</h2>
        </div>
        {page === 'workspace' && <span className="shortcut-hint">Shortcuts: / search · B dashboard · N sessions</span>}
      </div>
      <nav className="workspace-tabs" aria-label="Collection workspace sections">
        {panels.map(([id, label]) => (
          <button key={id} type="button" className={activePanel === id ? 'is-active' : ''} aria-current={activePanel === id ? 'page' : undefined} onClick={() => setActivePanel(id)}>
            {label}
          </button>
        ))}
      </nav>

      {activePanel === 'overview' && (
        <div className="workspace-grid">
          <article className="workspace-card dashboard-card">
            <h3>Collection dashboard</h3>
            <div className="progress-ring" style={{ '--progress': `${completionPercent * 3.6}deg` } as React.CSSProperties}>
              <strong>{completionPercent}%</strong><span>complete</span>
            </div>
            <p>{completed} of {souvenirs.length} souvenirs collected · {wishlisted} wishlisted</p>
            <div className="mini-progress"><span style={{ width: `${completionPercent}%` }} /></div>
          </article>
          <article className="workspace-card">
            <h3>Hero completion</h3>
            <div className="hero-progress-list">
              {heroProgress.slice(0, 8).map(({ hero, total, completed: done }) => (
                <div key={hero.id}>
                  <span>{hero.name}</span><strong>{done}/{total}</strong>
                  <div className="mini-progress"><span style={{ width: `${total ? done / total * 100 : 0}%` }} /></div>
                </div>
              ))}
            </div>
          </article>
          <article className="workspace-card">
            <h3>Recommendations</h3>
            {recommendations.map((item) => (
              <button className="recommendation" key={item.id} type="button" onClick={() => onOpenDetail(item)}>
                <span>{item.name}</span><small>{item.heroes.map((hero) => hero.name).join(', ')}</small>
              </button>
            ))}
          </article>
        </div>
      )}

      {activePanel === 'search' && (
        <div className="workspace-panel">
          <div className="advanced-filter-grid">
            <label className="wide-field">Search<input id="advanced-search" value={filters.query} onChange={(event) => setFilters({ ...filters, query: event.target.value })} placeholder="Name, hero, tag, or notes" /></label>
            <label>Status<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value as AdvancedFilters['status'] })}><option value="all">All</option><option value="completed">Collected</option><option value="incomplete">To find</option></select></label>
            <label>Availability<select value={filters.availability} onChange={(event) => setFilters({ ...filters, availability: event.target.value as AdvancedFilters['availability'] })}><option value="all">All</option><option value="exclusive">Exclusive</option><option value="shared">Shared</option></select></label>
            <label>Hero<select value={filters.hero} onChange={(event) => setFilters({ ...filters, hero: event.target.value })}><option value="">Any hero</option>{heroes.map((hero) => <option key={hero.id} value={hero.id}>{hero.name}</option>)}</select></label>
            <label>Category<select value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value })}><option value="">Any category</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
            <label>Tag<select value={filters.tag} onChange={(event) => setFilters({ ...filters, tag: event.target.value })}><option value="">Any tag</option>{tags.map((tag) => <option key={tag}>{tag}</option>)}</select></label>
            <label>Wishlist<select value={filters.wishlist} onChange={(event) => setFilters({ ...filters, wishlist: event.target.value as AdvancedFilters['wishlist'] })}><option value="all">Any</option><option value="yes">Wishlisted</option><option value="no">Not wishlisted</option></select></label>
            <label>Priority<select value={filters.priority} onChange={(event) => setFilters({ ...filters, priority: event.target.value as AdvancedFilters['priority'] })}><option value="all">Any</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="none">None</option></select></label>
            <label>Collected from<input type="date" value={filters.collectedFrom} onChange={(event) => setFilters({ ...filters, collectedFrom: event.target.value })} /></label>
            <label>Collected to<input type="date" value={filters.collectedTo} onChange={(event) => setFilters({ ...filters, collectedTo: event.target.value })} /></label>
            <label>Chapter<input type="number" min="0" value={filters.chapter} onChange={(event) => setFilters({ ...filters, chapter: event.target.value })} /></label>
            <label>Cooldown<select value={filters.cooldown} onChange={(event) => setFilters({ ...filters, cooldown: event.target.value as AdvancedFilters['cooldown'] })}><option value="all">Any</option><option value="none">No cooldown</option><option value="short">60s or less</option><option value="long">Over 60s</option></select></label>
            <label>Collection age<select value={filters.collectionAge} onChange={(event) => setFilters({ ...filters, collectionAge: event.target.value as AdvancedFilters['collectionAge'] })}><option value="all">Any</option><option value="recent">Collected this week</option><option value="never">Never collected</option></select></label>
            <label>Sort<select value={filters.sort} onChange={(event) => setFilters({ ...filters, sort: event.target.value as SortMode })}><option value="name">Name</option><option value="category">Category</option><option value="completion">Completion</option><option value="priority">Priority</option></select></label>
          </div>
          <div className="workspace-actions">
            <span>{advancedItems.length} matching entries</span>
            <button type="button" className="button button-muted" onClick={() => setFilters(EMPTY_FILTERS)}>Reset</button>
            <input aria-label="Preset name" value={presetName} onChange={(event) => setPresetName(event.target.value)} placeholder="Preset name" />
            <button type="button" className="button button-muted" onClick={savePreset}>Save preset</button>
          </div>
          <div className="preset-list">{presets.map((preset) => (
            <button type="button" key={preset.id} onClick={() => applyPreset(preset)}>{preset.name}<span onClick={(event) => { event.stopPropagation(); setPresets((current) => current.filter((item) => item.id !== preset.id)) }}>×</span></button>
          ))}</div>
          <div className="view-mode-row">
            <span>View</span>
            {(['cards', 'compact', 'table'] as const).map((mode) => <button key={mode} type="button" className={viewMode === mode ? 'is-active' : ''} onClick={() => setViewMode(mode)}>{mode}</button>)}
          </div>
          <div className="bulk-actions">
            <strong>{selectedIds.size} selected</strong>
            <button type="button" disabled={!selectedIds.size} onClick={() => onBulkCompletion(true)}>Mark collected</button>
            <button type="button" disabled={!selectedIds.size} onClick={() => onBulkCompletion(false)}>Mark incomplete</button>
            <button type="button" disabled={!selectedIds.size} onClick={() => selectedItems.forEach((item) => updateMeta(item.id, { wishlist: true }))}>Add to wishlist</button>
            <button type="button" disabled={!selectedIds.size} onClick={() => selectedItems.forEach((item) => updateMeta(item.id, { priority: 'high' }))}>Prioritize</button>
          </div>
          {viewMode === 'table' && (
            <div className="workspace-table-wrap"><table className="workspace-table"><thead><tr><th>Select</th><th>Souvenir</th><th>Hero</th><th>Status</th><th>Priority</th><th>Notes</th></tr></thead><tbody>
              {advancedItems.map((item) => {
                const meta = metaFor(item.id)
                return <tr key={item.id}><td><input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => onToggleSelected(item.id)} /></td><th><button type="button" onClick={() => onOpenDetail(item)}>{item.name}</button></th><td>{item.heroes.map((hero) => hero.name).join(', ')}</td><td>{item.completed ? 'Collected' : 'To find'}</td><td>{meta.priority}</td><td>{meta.notes || '—'}</td></tr>
              })}
            </tbody></table></div>
          )}
        </div>
      )}

      {activePanel === 'planning' && (
        <div className="workspace-grid">
          <article className="workspace-card">
            <h3>Unlock sequence planner</h3>
            {unlockPlan.map(({ hero, missing }, index) => <div className="sequence-row" key={hero.id}><span>{index + 1}</span><strong>{hero.name}</strong><small>{missing} missing exclusives · {account?.heroUnlockCost ?? 100} pts</small></div>)}
          </article>
          <article className="workspace-card">
            <h3>Hero groups and notes</h3>
            <label>Group filter<select value={selectedGroup} onChange={(event) => setSelectedGroup(event.target.value)}><option value="">All groups</option>{groups.map((group) => <option key={group}>{group}</option>)}</select></label>
            {heroes.filter((hero) => !selectedGroup || heroMetadata[hero.id]?.group === selectedGroup).map((hero) => {
              const meta = heroMetadata[hero.id] ?? { heroId: hero.id, group: '', notes: '' }
              return (
                <div className="item-meta-row" key={hero.id}>
                  <strong>{hero.name}</strong>
                  <input
                    value={meta.group}
                    placeholder="Hero group"
                    onChange={(event) => updateHeroMeta(hero.id, { group: event.target.value })}
                  />
                  <textarea
                    value={meta.notes}
                    placeholder="Hero notes"
                    onChange={(event) => updateHeroMeta(hero.id, { notes: event.target.value })}
                  />
                </div>
              )
            })}
            {souvenirs.filter((item) => !selectedGroup || metaFor(item.id).group === selectedGroup).slice(0, 12).map((item) => {
              const meta = metaFor(item.id)
              return <div className="item-meta-row" key={item.id}><strong>{item.name}</strong><input value={meta.group} placeholder="Group" onChange={(event) => updateMeta(item.id, { group: event.target.value })} /><textarea value={meta.notes} placeholder="Notes" onChange={(event) => updateMeta(item.id, { notes: event.target.value })} /></div>
            })}
          </article>
          <article className="workspace-card">
            <h3>Hero comparison</h3>
            <label>Compare heroes<select onChange={(event) => { if (event.target.value && compareIds.length < 3) setCompareIds((current) => [...current, event.target.value]) }}><option value="">Add hero</option>{heroes.map((hero) => <option key={hero.id} value={hero.id}>{hero.name}</option>)}</select></label>
            <div className="comparison-grid">{compareItems.map((item) => {
              const progress = heroProgress.find((entry) => entry.hero.id === item.id)
              return <div key={item.id}><strong>{item.name}</strong><span>{progress?.completed ?? 0}/{progress?.total ?? 0} exclusive</span><span>{item.unlocked ? 'Unlocked' : 'Locked'}</span></div>
            })}</div>
          </article>
        </div>
      )}

      {activePanel === 'heroes' && (
        <div className="workspace-panel">
          <h3>Hero completion dashboard</h3>
          <div className="hero-completion-grid">{heroProgress.map(({ hero, total, completed: done }) => (
            <article key={hero.id}><strong>{hero.name}</strong><span>{done} / {total} exclusives</span><div className="mini-progress"><span style={{ width: `${total ? done / total * 100 : 0}%` }} /></div><small>{hero.unlocked ? 'Unlocked' : 'Locked'} · {total === done && total > 0 ? 'Complete' : 'In progress'}</small></article>
          ))}</div>
        </div>
      )}

      {activePanel === 'sessions' && (
        <div className="workspace-grid">
          <article className="workspace-card">
            <h3>{editingSessionId ? 'Edit session' : 'Log a game session'}</h3>
            <form id="session-log-form" className="stack-form" onSubmit={logSession}>
              <label>Outcome<select value={sessionDraft.outcome} onChange={(event) => {
                const outcome = event.target.value as 'win' | 'loss'
                setSessionDraft({
                  ...sessionDraft,
                  outcome,
                  points: String(outcome === 'win' ? account?.pointsPerWin ?? 0 : account?.pointsPerLoss ?? 0),
                })
              }}><option value="win">Win</option><option value="loss">Loss</option></select></label>
              <label>Minutes<input type="number" min="0" step="1" value={sessionDraft.minutes} onChange={(event) => {
                const minutes = durationFrom(event.target.value, sessionDraft.seconds)
                setSessionDraft({
                  ...sessionDraft,
                  minutes: event.target.value,
                  startedAt: !editingSessionId && Number.isFinite(minutes) && minutes > 0 ? startForMinutes(minutes) : sessionDraft.startedAt,
                })
              }} /></label>
              <label>Seconds<input type="number" min="0" max="59" step="1" value={sessionDraft.seconds} onChange={(event) => {
                const minutes = durationFrom(sessionDraft.minutes, event.target.value)
                setSessionDraft({
                  ...sessionDraft,
                  seconds: event.target.value,
                  startedAt: !editingSessionId && Number.isFinite(minutes) && minutes > 0 ? startForMinutes(minutes) : sessionDraft.startedAt,
                })
              }} /></label>
              <small>Duration: {Number.isFinite(durationFrom(sessionDraft.minutes, sessionDraft.seconds)) && durationFrom(sessionDraft.minutes, sessionDraft.seconds) > 0 ? formatDuration(durationFrom(sessionDraft.minutes, sessionDraft.seconds)) : '—'}</small>
              <div className="session-started-field">
                <label>Started<input type="datetime-local" value={sessionDraft.startedAt} onChange={(event) => setSessionDraft({ ...sessionDraft, startedAt: event.target.value })} /></label>
                <button type="button" className="button button-muted" onClick={() => setSessionDraft({ ...sessionDraft, startedAt: toLocalInputValue(new Date()) })}>Now</button>
              </div>
              <label>Points earned<input type="number" min="0" step="1" value={sessionDraft.points} onChange={(event) => setSessionDraft({ ...sessionDraft, points: event.target.value })} /></label>
              <label>Difficulty<input type="number" min="1" step="1" value={sessionDraft.difficulty} onChange={(event) => setSessionDraft({ ...sessionDraft, difficulty: event.target.value })} /></label>
              <div className="session-hero-picker" role="group" aria-label="Hero">
                <span className="session-hero-picker-label">Hero</span>
                <button type="button" className={`hero-filter-card session-hero-option${sessionDraft.heroId === '' ? ' is-selected' : ''}`} aria-pressed={sessionDraft.heroId === ''} onClick={() => setSessionDraft({ ...sessionDraft, heroId: '' })}>
                  <span className="hero-card-name">No hero</span>
                </button>
                {heroes.filter((hero) => hero.unlocked).map((hero) => (
                  <button key={hero.id} type="button" className={`hero-filter-card session-hero-option${sessionDraft.heroId === hero.id ? ' is-selected' : ''}`} aria-pressed={sessionDraft.heroId === hero.id} onClick={() => setSessionDraft({
                  ...sessionDraft,
                  heroId: hero.id,
                  souvenirIds: sessionDraft.souvenirIds.filter((id) => {
                    const item = souvenirById.get(id)
                    return item ? souvenirFitsHero(item, hero.id) : false
                  }),
                })}>
                    <span className="hero-card-portrait">
                      {hero.iconUrl ? <img className="hero-card-icon" src={hero.iconUrl} alt="" loading="lazy" /> : hero.name.slice(0, 1)}
                    </span>
                    <span className="hero-card-name">{hero.name}</span>
                  </button>
                ))}
                {heroes.every((hero) => !hero.unlocked) && <small>No unlocked heroes yet.</small>}
              </div>
              <div className="session-souvenir-picker" role="group" aria-label="Souvenirs earned">
                <span className="session-souvenir-picker-label">Souvenirs earned</span>
                <input
                  type="search"
                  className="session-souvenir-search"
                  placeholder="Search souvenirs..."
                  value={souvenirSearch}
                  onChange={(event) => setSouvenirSearch(event.target.value)}
                />
                {selectedSouvenirs.length > 0 && (
                  <div className="session-souvenir-selected">
                    <strong>Selected ({selectedSouvenirs.length})</strong>
                    <div className="session-souvenir-chips">
                      {selectedSouvenirs.map((item) => (
                        <button key={item.id} type="button" className={`session-souvenir-chip is-${item.completed ? 'collected' : 'needed'}`} title="Remove" onClick={() => toggleSessionSouvenir(item.id)}>
                          {item.iconUrl && <img className="session-souvenir-icon" src={item.iconUrl} alt="" />}
                          <span>{item.name} ×</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {souvenirColumns.map((column) => (
                  <div key={column.title} className={`session-souvenir-column is-${column.tone}`}>
                    <strong>{column.title} ({column.items.length})</strong>
                    <div className="session-souvenir-list">
                      {column.items.map((item) => {
                        const selected = sessionDraft.souvenirIds.includes(item.id)
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`session-souvenir-option${selected ? ' is-selected' : ''}`}
                            aria-pressed={selected}
                            onClick={() => toggleSessionSouvenir(item.id)}
                          >
                            {item.iconUrl && <img className="session-souvenir-icon" src={item.iconUrl} alt="" loading="lazy" />}
                            <span>{item.name}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <label>Notes<textarea value={sessionDraft.note} onChange={(event) => setSessionDraft({ ...sessionDraft, note: event.target.value })} /></label>
              <strong>Default reward: {sessionDraft.outcome === 'win' ? account?.pointsPerWin ?? 0 : account?.pointsPerLoss ?? 0} points</strong>
              <div className="inline-form">
                <button className="button button-gold" type="submit">{editingSessionId ? 'Save changes' : 'Log session'}</button>
                {editingSessionId && <button type="button" className="button button-muted" onClick={resetSessionDraft}>Cancel edit</button>}
              </div>
            </form>
          </article>
          <article className="workspace-card">
            <h3>Session history</h3>
            {visibleSessions.map((session) => (
              <div className="history-row" key={session.id}>
                <strong className={`history-outcome is-${session.outcome}`}>{session.outcome === 'win' ? 'WIN' : 'LOSS'}</strong>
                <span>{formatDuration(session.minutes)} · +{session.points} pts · Difficulty {session.difficulty}</span>
                <span className="history-details">
                  {(() => {
                    const hero = heroes.find((entry) => entry.id === session.heroId)
                    return (
                      <span className="history-chip">
                        {hero?.iconUrl && <img className="history-icon" src={hero.iconUrl} alt="" />}
                        {session.heroName || 'No hero'}
                      </span>
                    )
                  })()}
                  {session.souvenirIds.length ? session.souvenirIds.map((id) => {
                    const item = souvenirById.get(id)
                    return (
                      <span key={id} className="history-chip">
                        {item?.iconUrl && <img className="history-icon" src={item.iconUrl} alt="" />}
                        {item?.name ?? id}
                      </span>
                    )
                  }) : <span className="history-chip">No souvenirs</span>}
                </span>
                <small>{formatDate(session.createdAt)} · {session.note}</small>
                <button type="button" className="button button-muted" onClick={() => startEditSession(session)}>
                  Edit session
                </button>
                <button type="button" className="button button-danger" onClick={() => void removeSession(session)}>
                  Remove session
                </button>
              </div>
            ))}
            {sessionPageCount > 1 && (
              <div className="inline-form">
                <button type="button" className="button button-muted" disabled={currentSessionPage <= 1} onClick={() => setSessionPage(currentSessionPage - 1)}>
                  Previous
                </button>
                <span>Page {currentSessionPage} of {sessionPageCount}</span>
                <button type="button" className="button button-muted" disabled={currentSessionPage >= sessionPageCount} onClick={() => setSessionPage(currentSessionPage + 1)}>
                  Next
                </button>
              </div>
            )}
            <div className="derived-rewards">
              <strong>Derived averages</strong>
              <span>{derivedRewards.win} points/win · {derivedRewards.loss} points/loss · {derivedRewards.minutes} minutes/game</span>
              <button type="button" className="button button-muted" onClick={applyDerivedRewards}>
                Apply derived rewards
              </button>
            </div>
          </article>
        </div>
      )}

      {activePanel === 'points' && (
        <div className="workspace-grid">
          <article className="workspace-card">
            <h3>History filters and export</h3>
            <div className="inline-form">
              <select aria-label="Transaction type" value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value)}><option value="all">All actions</option><option value="points_added">Points added</option><option value="manual_adjustment">Adjustments</option><option value="upgrade">Upgrades</option><option value="hero_unlock">Hero unlocks</option><option value="session_removed">Session removals</option><option value="reversal">Reversals</option></select>
              <select aria-label="Transaction direction" value={historyDirection} onChange={(event) => setHistoryDirection(event.target.value)}><option value="all">All directions</option><option value="gain">Gains</option><option value="spend">Spends</option></select>
              <input aria-label="Search history" value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} placeholder="Search history" />
              <button type="button" className="button button-muted" onClick={exportHistory}>Export CSV</button>
            </div>
            <p>{filteredTransactions.length} filtered entries</p>
            <div className="workspace-table-wrap">
              <table className="workspace-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Action</th>
                    <th>Points</th>
                    <th>Balance</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.map((transaction) => (
                    <tr key={transaction.id}>
                      <td>{formatDate(transaction.createdAt)}</td>
                      <th>{transaction.description}</th>
                      <td>{transaction.pointsDelta >= 0 ? '+' : '−'}{Math.abs(transaction.pointsDelta)}</td>
                      <td>{transaction.balanceAfter}</td>
                      <td>{transaction.reversed ? 'Reversed' : 'Active'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
          <article className="workspace-card">
            <h3>Point projections</h3>
            <p>
              {projection.wins} wins or {projection.losses} losses; about {Math.round(projection.minutes)} minutes at the current win reward.
            </p>
            <button type="button" className="button button-muted" onClick={createSnapshot}>Create snapshot</button>
            {snapshots.slice(-5).reverse().map((snapshot) => (
              <div className="history-row" key={snapshot.id}>
                <strong>{snapshot.points} points</strong>
                <span>{snapshot.completed}/{snapshot.total} collected</span>
                <small>{formatDate(snapshot.createdAt)}</small>
                <button type="button" className="button button-muted" onClick={() => restoreSnapshot(snapshot)}>
                  Restore balance
                </button>
              </div>
            ))}
          </article>
          <article className="workspace-card">
            <h3>Point-rule profiles</h3>
            <form className="inline-form" onSubmit={saveProfile}>
              <input aria-label="Profile name" value={profileDraft.name} onChange={(event) => setProfileDraft({ ...profileDraft, name: event.target.value })} placeholder="Profile name" />
              <input aria-label="Win points" type="number" value={profileDraft.win} onChange={(event) => setProfileDraft({ ...profileDraft, win: event.target.value })} placeholder="Win" />
              <input aria-label="Loss points" type="number" value={profileDraft.loss} onChange={(event) => setProfileDraft({ ...profileDraft, loss: event.target.value })} placeholder="Loss" />
              <input aria-label="Minutes" type="number" value={profileDraft.minutes} onChange={(event) => setProfileDraft({ ...profileDraft, minutes: event.target.value })} placeholder="Minutes" />
              <button className="button button-muted" type="submit">Save profile</button>
            </form>
            {ruleProfiles.map((profile) => <button className="profile-row" type="button" key={profile.id} onClick={() => {
              setProfileDraft({ name: profile.name, win: String(profile.win), loss: String(profile.loss), minutes: String(profile.minutes) })
              void apiRequest('/api/account/game-rewards', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pointsPerWin: profile.win, pointsPerLoss: profile.loss, averageMatchMinutes: profile.minutes }) })
                .catch((error: unknown) => setDataMessage(error instanceof Error ? error.message : 'Could not apply the rule profile.'))
            }}>{profile.name}<span>{profile.win} win · {profile.loss} loss · {profile.minutes}m</span></button>)}
          </article>
        </div>
      )}

      {activePanel === 'preferences' && (
        <div className="workspace-panel preferences-panel">
          <h3>Profiles</h3>
          <div className="profile-list">
            {profiles.map((profile) => (
              <div className="profile-list-row" key={profile.id}>
                <button
                  type="button"
                  className={profile.active ? 'is-active' : ''}
                  onClick={() => void activateAccountProfile(profile)}
                >
                  {profile.name}{profile.active ? ' · Active' : ''}
                </button>
                {!profile.active && (
                  <button type="button" aria-label={`Delete ${profile.name}`} onClick={() => void deleteAccountProfile(profile)}>
                    Delete
                  </button>
                )}
              </div>
            ))}
          </div>
          <form className="inline-form" onSubmit={(event) => void createAccountProfile(event)}>
            <input
              aria-label="Profile id"
              value={accountProfileDraft.id}
              onChange={(event) => setAccountProfileDraft({ ...accountProfileDraft, id: event.target.value })}
              placeholder="Profile id"
            />
            <input
              aria-label="Profile name"
              value={accountProfileDraft.name}
              onChange={(event) => setAccountProfileDraft({ ...accountProfileDraft, name: event.target.value })}
              placeholder="Profile name"
            />
            <button className="button button-muted" type="submit">Create profile</button>
          </form>
          <h3>Persistent UI preferences</h3>
          <label>Theme<select value={preferences.theme} onChange={(event) => setPreferences({ ...preferences, theme: event.target.value as UiPreferences['theme'] })}><option value="dark">Classic dark</option><option value="light">Light</option><option value="contrast">High contrast</option></select></label>
          <label><input type="checkbox" checked={preferences.compact} onChange={(event) => setPreferences({ ...preferences, compact: event.target.checked })} />Compact spacing</label>
          <label><input type="checkbox" checked={preferences.reducedMotion} onChange={(event) => setPreferences({ ...preferences, reducedMotion: event.target.checked })} />Reduce motion</label>
          <label><input type="checkbox" checked={preferences.largeText} onChange={(event) => setPreferences({ ...preferences, largeText: event.target.checked })} />Large text</label>
          <label><input type="checkbox" checked={preferences.notifications} onChange={(event) => setPreferences({ ...preferences, notifications: event.target.checked })} />Enable notifications</label>
          <button type="button" className="button button-muted" onClick={saveUiPreferences}>
            Save and test notification
          </button>
        </div>
      )}

      {activePanel === 'data' && (
        <div className="workspace-grid">
          <article className="workspace-card">
            <h3>Validation and integrity</h3>
            <button type="button" className="button button-muted" onClick={validateData}>Validate catalog</button>
            {integrity.length ? <ul>{integrity.map((issue, index) => <li key={index}>{issue}</li>)}</ul> : <p>Catalog integrity checks have not reported issues.</p>}
          </article>
          <article className="workspace-card">
            <h3>Catalog diff</h3>
            <button type="button" className="button button-muted" onClick={() => void handleCatalogDiff()}>
              Compare bundled catalog
            </button>
            {catalogDiff && <p>{catalogDiff.added} added · {catalogDiff.removed} removed · {catalogDiff.changed} changed</p>}
            <button type="button" className="button button-gold" onClick={() => void applyCatalogUpdate()}>
              Apply bundled update
            </button>
          </article>
          <article className="workspace-card">
            <h3>Backup and restore</h3>
            <button type="button" className="button button-muted" onClick={backup}>Download backup</button>
            <label className="file-button">Restore backup<input type="file" accept=".json" onChange={restore} /></label>
            <button type="button" className="button button-muted" onClick={() => downloadText('souvenir-ledger-export.json', JSON.stringify(souvenirs, null, 2))}>Export catalog JSON</button>
            <button type="button" className="button button-muted" onClick={() => void downloadShareSnapshot()}>Download share snapshot</button>
          </article>
          <article className="workspace-card">
            <h3>Import preview</h3>
            <label className="file-button">Preview JSON or CSV<input type="file" accept=".json,.csv" onChange={handlePreview} /></label>
            {preview && <p>{preview.count} rows · Preview: {preview.sample.join(', ')}</p>}
            {preview && (
              <div className="inline-form">
                <label>Conflict resolution
                  <select value={importResolution} onChange={(event) => setImportResolution(event.target.value as typeof importResolution)}>
                    <option value="skip">Skip conflicts</option>
                    <option value="overwrite">Overwrite conflicts</option>
                    <option value="merge">Merge conflicts</option>
                  </select>
                </label>
                <button type="button" className="button button-gold" onClick={() => void applyPreview()}>Apply import</button>
              </div>
            )}
          </article>
          <article className="workspace-card">
            <h3>Database maintenance</h3>
            <button type="button" className="button button-muted" onClick={() => void runMaintenance('/api/database/compact', 'Database compacted.')}>
              Compact database
            </button>
            <button type="button" className="button button-muted" onClick={() => {
              if (window.confirm('Reset all souvenir completion data?')) void runMaintenance('/api/database/reset-collection', 'Collection progress reset.')
            }}>
              Reset collection
            </button>
            <button type="button" className="button button-muted" onClick={() => {
              if (window.confirm('Reset level, points, and point history?')) void runMaintenance('/api/database/reset-account', 'Account reset.')
            }}>
              Reset account
            </button>
          </article>
          {dataMessage && <p className="data-message" role="status">{dataMessage}</p>}
        </div>
      )}
    </section>
  )
}
