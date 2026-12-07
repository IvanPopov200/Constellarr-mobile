import { useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'

import { me, type AuthUser, type Permission } from '@/api/auth'
import { ApiError, createClient, type ApiClient } from '@/api/client'
import { createCredentials, type Credentials } from '@/session/credentials'
import { signOut, type SignOut } from '@/session/sign-out'
import { loadConnection, saveConnection, type Saved } from '@/session/storage'

type Session = {
  // False until the stored connection has been read, so the first screen is never a guess.
  ready: boolean
  connection: Saved | null
  client: ApiClient | null
  // Null until /auth/me answers; unreachable says the last attempt could not reach the server.
  user: AuthUser | null
  unreachable: boolean
  can: (permission: Permission) => boolean
  // Resolves once the server has accepted the token; rejects with the ApiError otherwise. An aborted signal, even one
  // that arrives while the keystore is saving, leaves the phone signed out.
  connect: (connection: Saved, signal?: AbortSignal) => Promise<void>
  // Signs out at once; resolves when the server has had its chance to revoke a token this app minted.
  signOut: () => Promise<SignOut>
  // Asks the server whether the token still works; a revoked one signs the phone out.
  recheck: () => void
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient()
  const [ready, setReady] = useState(false)
  const [state, setState] = useState<Credentials>({ connection: null, client: null, user: null, unreachable: false })
  const [credentials] = useState(() =>
    createCredentials(saveConnection, (next, switched) => {
      if (switched) queries.clear()
      setState(next)
    }),
  )

  useEffect(() => {
    loadConnection()
      .then(credentials.load)
      .finally(() => setReady(true))
  }, [credentials])

  useEffect(() => {
    credentials.check()
  }, [state.client, credentials])

  // After an offline launch the account is unknown until the server answers, so ask again each time the app returns.
  useEffect(() => {
    if (state.user || !state.client) return
    const subscription = AppState.addEventListener('change', (next) => next === 'active' && credentials.check())
    return () => subscription.remove()
  }, [state.user, state.client, credentials])

  // A query answered 401 may mean the token was revoked, or only that Jellyfin refused, so ask the server again.
  useEffect(
    () =>
      queries.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && event.action.type === 'error' && event.action.error instanceof ApiError && event.action.error.kind === 'unauthorized') credentials.check()
      }),
    [credentials, queries],
  )

  const session = useMemo<Session>(
    () => ({
      ready,
      ...state,
      can: (permission) => state.user?.permissions.includes(permission) ?? false,
      connect: async (next, signal) => {
        const user = await me(createClient(next), signal)
        await credentials.replace(next, user, signal)
      },
      signOut: async () => (state.connection && state.client ? signOut(state.connection, state.client, credentials.forget) : { token: 'revoked', forgotten: true }),
      recheck: credentials.check,
    }),
    [ready, state, credentials],
  )

  return <SessionContext value={session}>{children}</SessionContext>
}

export function useSession() {
  const session = use(SessionContext)
  if (!session) throw new Error('useSession needs a SessionProvider above it')
  return session
}

// For screens behind the sign-in gate, where a client always exists.
export function useApi() {
  const { client } = useSession()
  if (!client) throw new Error('useApi was called on a screen that is reachable while signed out')
  return client
}
