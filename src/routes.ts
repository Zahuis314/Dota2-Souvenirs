import { useCallback, useEffect, useState } from 'react'
import type { MouseEvent } from 'react'

export type AppRoute = 'souvenirs' | 'workspace' | 'path' | 'settings'

export const ROUTES: ReadonlyArray<{ route: AppRoute; path: string; label: string }> = [
  { route: 'souvenirs', path: '/souvenirs', label: 'Heroes & souvenirs' },
  { route: 'workspace', path: '/workspace', label: 'Workspace & points' },
  { route: 'path', path: '/souvenirs-path', label: 'Souvenir path' },
  { route: 'settings', path: '/settings', label: 'Settings' },
]

const DEFAULT_ROUTE: AppRoute = 'souvenirs'

function routeForPath(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '')
  return ROUTES.find((item) => item.path === normalized)?.route ?? DEFAULT_ROUTE
}

export function useRoute(): [AppRoute, (path: string) => void] {
  const [route, setRoute] = useState<AppRoute>(() => routeForPath(window.location.pathname))

  useEffect(() => {
    const knownPath = ROUTES.some((item) => item.path === window.location.pathname.replace(/\/+$/, ''))
    if (!knownPath) window.history.replaceState(null, '', ROUTES[0].path)
    const sync = () => setRoute(routeForPath(window.location.pathname))
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) window.history.pushState(null, '', path)
    setRoute(routeForPath(path))
  }, [])

  return [route, navigate]
}

export function routeLinkClick(event: MouseEvent<HTMLAnchorElement>, navigate: (path: string) => void, path: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigate(path)
}
