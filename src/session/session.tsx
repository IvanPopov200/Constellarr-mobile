import { useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'

import { me, type AuthUser, type Permission } from '@/api/auth'
import { createClient, type ApiClient } from '@/api/client'
import { createCredentials, type Credentials } from '@/session/credentials'
import { signOut, type SignOut } from '@/session/sign-out'
import { loadConnection, saveConnection, SavedAddressRefused, type Saved } from '@/session/storage'
import { recheckOnRefusal } from '@/session/watch'

type Session = {
  // False until the stored connection has been read, so the first screen is never a guess.
  ready: boolean
  connection: Saved | null
  client: ApiClient | null
  // Null until /auth/me answers; unreachable says the last attempt could not reach the server.
  user: AuthUser | null
  unreachable: boolean
  // Why the saved connection was not used at launch, for the sign-in screen to say.
  savedProblem: string | undefined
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
  const [savedProblem, setSavedProblem] = useState<string>()
  const [state, setState] = useState<Credentials>({ connection: null, client: null, user: null, unreachable: false })
  const [credentials] = useState(() =>
    createCredentials(saveConnection, (next, switched) => {
      if (switched) queries.clear()
      setState(next)
    }),
  )

  useEffect(() => {
    loadConnection()
      .then(credentials.load, (error: unknown) => error instanceof SavedAddressRefused && setSavedProblem(error.message))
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

  useEffect(() => recheckOnRefusal(queries, credentials.check), [credentials, queries])

  const session = useMemo<Session>(
    () => ({
      ready,
      ...state,
      savedProblem,
      can: (permission) => state.user?.permissions.includes(permission) ?? false,
      connect: async (next, signal) => {
        const user = await me(createClient(next), signal)
        await credentials.replace(next, user, signal)
      },
      signOut: async () => (state.connection && state.client ? signOut(state.connection, state.client, credentials.forget) : { token: 'revoked', forgotten: true }),
      recheck: credentials.check,
    }),
    [ready, state, savedProblem, credentials],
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
