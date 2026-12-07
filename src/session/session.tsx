import { useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'

import { me, type AuthUser, type Permission } from '@/api/auth'
import { ApiError, createClient, type ApiClient, type Connection } from '@/api/client'
import { createCredentials, type Credentials } from '@/session/credentials'
import { signOut } from '@/session/sign-out'
import { loadConnection, saveConnection } from '@/session/storage'

type Session = {
  // False until the stored connection has been read, so the first screen is never a guess.
  ready: boolean
  connection: Connection | null
  client: ApiClient | null
  user: AuthUser | null
  can: (permission: Permission) => boolean
  // Resolves once the server has accepted the token; rejects with the ApiError otherwise.
  connect: (connection: Connection) => Promise<void>
  // Resolves false when the server could not revoke the token; the phone is signed out either way.
  signOut: () => Promise<boolean>
  // Asks the server whether the token still works; a revoked one signs the phone out.
  recheck: () => void
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient()
  const [ready, setReady] = useState(false)
  const [state, setState] = useState<Credentials>({ connection: null, client: null, user: null })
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
      connect: async (next) => credentials.replace(next, await me(createClient(next))),
      signOut: () => (state.client ? signOut(state.client, () => credentials.replace(null, null)) : Promise.resolve(true)),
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
