import { useEffect, useState, type ReactNode } from 'react'
import { endGuestSession, isGuestSession, startGuestSession } from './guest/guestMode'

type CurrentUser = {
  id: string
  email: string
  name: string
  picture: string
}

type SessionState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'guest' }
  | { status: 'signed-in'; user: CurrentUser }

const loginMessages: Record<string, string> = {
  failed: 'Google sign-in did not complete. Please try again.',
  unavailable: 'Google sign-in is not configured on this server.',
}

function readLoginError() {
  const reason = new URLSearchParams(window.location.search).get('login')
  return reason ? (loginMessages[reason] ?? 'Google sign-in failed. Please try again.') : null
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: 'loading' })
  const [loginError] = useState(readLoginError)

  useEffect(() => {
    if (loginError) window.history.replaceState(null, '', window.location.pathname)

    let active = true
    const fallback = () => (isGuestSession() ? { status: 'guest' as const } : { status: 'signed-out' as const })
    fetch('/api/me')
      .then(async (response) => {
        if (!active) return
        if (response.ok) {
          const body = await response.json() as { user: CurrentUser }
          endGuestSession()
          setSession({ status: 'signed-in', user: body.user })
        } else {
          setSession(fallback())
        }
      })
      .catch(() => {
        if (active) setSession(fallback())
      })
    return () => {
      active = false
    }
  }, [loginError])

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' })
    setSession({ status: 'signed-out' })
  }

  function continueAsGuest() {
    startGuestSession()
    setSession({ status: 'guest' })
  }

  function endGuest() {
    endGuestSession()
    setSession({ status: 'signed-out' })
  }

  if (session.status === 'loading') {
    return <main className="auth-screen" aria-busy="true" />
  }

  if (session.status === 'signed-out') {
    return (
      <main className="auth-screen">
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title">Dota 2 Souvenirs</h1>
          <p>Sign in with Google to keep your own souvenir collection in the database, or continue as a guest.</p>
          {loginError && <p className="auth-error" role="alert">{loginError}</p>}
          <a className="button button-gold auth-google" href="/api/auth/google">Sign in with Google</a>
          <button className="button button-muted" type="button" onClick={continueAsGuest}>Continue as guest</button>
          <p className="auth-note">Guest data stays in this browser only.</p>
        </section>
      </main>
    )
  }

  if (session.status === 'guest') {
    return (
      <>
        <div className="account-session" aria-label="Guest session">
          <span className="account-session-name">Guest · data stays in this browser</span>
          <a className="button button-gold" href="/api/auth/google">Sign in with Google</a>
          <button className="button button-muted" type="button" onClick={endGuest}>End guest session</button>
        </div>
        {children}
      </>
    )
  }

  return (
    <>
      <div className="account-session" aria-label="Signed in account">
        <span className="account-session-name">{session.user.name || session.user.email}</span>
        <button className="button button-muted" type="button" onClick={signOut}>Sign out</button>
      </div>
      {children}
    </>
  )
}
