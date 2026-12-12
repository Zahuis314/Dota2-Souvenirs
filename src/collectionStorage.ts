import { useEffect, useState } from 'react'

export function usePersistentState<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key)
      return stored === null ? initialValue : JSON.parse(stored) as T
    } catch {
      return initialValue
    }
  })

  useEffect(() => {
    try {
      const serialized = JSON.stringify(value)
      if (localStorage.getItem(key) !== serialized) {
        localStorage.setItem(key, serialized)
        window.dispatchEvent(new CustomEvent('ledger-storage-change', { detail: key }))
      }
    } catch {
      // Browsers can reject storage when privacy or quota settings are restrictive.
    }
  }, [key, value])

  useEffect(() => {
    const sync = (event: Event) => {
      if ('detail' in event && event.detail !== key) return
      try {
        const stored = localStorage.getItem(key)
        if (stored !== null && stored !== JSON.stringify(value)) {
          setValue(JSON.parse(stored) as T)
        }
      } catch {
        // Ignore malformed external values.
      }
    }
    window.addEventListener('storage', sync)
    window.addEventListener('ledger-storage-change', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('ledger-storage-change', sync)
    }
  }, [key, value])

  return [value, setValue] as const
}

export function downloadText(filename: string, contents: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([contents], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function csvCell(value: unknown) {
  const text = String(value ?? '')
  return `"${text.replaceAll('"', '""')}"`
}

export async function apiRequest<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(path, options)
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error(response.ok ? 'The server returned an invalid response.' : `Request failed with HTTP ${response.status}.`)
  }
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'The request could not be completed.'
    throw new Error(message)
  }
  return body as T
}
