import { useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'

import { me, type AuthUser, type Permission } from '@/api/auth'
import { ApiError, createClient, type ApiClient, type Connection } from '@/api/client'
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
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient()
  const [ready, setReady] = useState(false)
  const [connection, setConnection] = useState<Connection | null>(null)
  const [user, setUser] = useState<AuthUser | null>(null)

  useEffect(() => {
    loadConnection()
      .then(setConnection)
      .finally(() => setReady(true))
  }, [])

  const client = useMemo(() => (connection ? createClient(connection) : null), [connection])

  useEffect(() => {
    if (!client) return
    const controller = new AbortController()
    const check = () =>
      me(client, controller.signal).then(setUser, (error: unknown) => {
        // A revoked or expired token signs the app out; an unreachable server keeps it, since phones leave the network.
        if (error instanceof ApiError && error.kind === 'unauthorized') saveConnection(null).then(() => setConnection(null))
      })
    check()
    // A query answered 401 may mean the token was revoked, or only that Jellyfin refused, so ask the server again.
    const unsubscribe = queries.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error' && event.action.error instanceof ApiError && event.action.error.kind === 'unauthorized') check()
    })
    return () => {
      controller.abort()
      unsubscribe()
    }
  }, [client, queries])

  const session = useMemo<Session>(
    () => ({
      ready,
      connection,
      client,
      user,
      can: (permission) => user?.permissions.includes(permission) ?? false,
      connect: async (next) => {
        const account = await me(createClient(next))
        await saveConnection(next)
        queries.clear()
        setUser(account)
        setConnection(next)
      },
      signOut: () =>
        client
          ? signOut(client, async () => {
              await saveConnection(null)
              queries.clear()
              setUser(null)
              setConnection(null)
            })
          : Promise.resolve(true),
    }),
    [ready, connection, client, user, queries],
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
