// A guest session is a browser-side flag. Its data lives in the browser's IndexedDB.
const storageKey = 'souvenir-ledger-guest-session'

export function isGuestSession() {
  try {
    return localStorage.getItem(storageKey) === 'true'
  } catch {
    return false
  }
}

export function startGuestSession() {
  localStorage.setItem(storageKey, 'true')
}

export function endGuestSession() {
  localStorage.removeItem(storageKey)
}
