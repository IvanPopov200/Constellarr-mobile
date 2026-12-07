import { me, type AuthUser } from '@/api/auth'
import { ApiError, createClient, type ApiClient } from '@/api/client'
import type { Saved } from '@/session/storage'

// unreachable is true when the last account check could not reach the server, so the account is unknown, not loading.
export type Credentials = { connection: Saved | null; client: ApiClient | null; user: AuthUser | null; unreachable: boolean }

const checkMs = 15_000
const deleteTries = 3

// The connection in memory and in the keystore. Changes run one at a time, so a slow keystore write never lands after a
// newer change, and a check answered for a connection that has since been replaced changes nothing.
export function createCredentials(save: (connection: Saved | null) => Promise<void>, publish: (state: Credentials, switched: boolean) => void, retryMs = 500) {
  let state: Credentials = { connection: null, client: null, user: null, unreachable: false }
  let queue: Promise<unknown> = Promise.resolve()
  let checking: { client: ApiClient; controller: AbortController } | null = null

  const set = (connection: Saved | null, user: AuthUser | null, unreachable = false) => {
    const switched = connection !== state.connection
    if (switched) checking?.controller.abort()
    state = { connection, client: !switched ? state.client : connection && createClient(connection), user, unreachable }
    publish(state, switched)
  }
  const serial = (task: () => Promise<void>) => {
    const run = queue.then(task)
    queue = run.catch(() => undefined)
    return run
  }
  // Drops the connection at once, so nothing else runs with its token, then deletes it from the keystore in turn unless
  // a newer sign-in has been saved meanwhile, trying again before giving up. Resolves false when the keystore still holds
  // it, so the next launch would restore it; does nothing once that connection was replaced.
  const forget = (connection: Saved) => {
    if (state.connection !== connection) return Promise.resolve(true)
    set(null, null)
    return serial(async () => {
      for (let attempt = 1; !state.connection; attempt++) {
        try {
          return await save(null)
        } catch (error) {
          if (attempt === deleteTries) throw error
          await new Promise((resolve) => setTimeout(resolve, retryMs))
        }
      }
    }).then(
      () => true,
      () => false,
    )
  }

  return {
    load: (connection: Saved | null) => set(connection, null),
    // A sign-in cancelled while its save was pending puts back what memory holds, so it never comes back on the next launch.
    replace: (connection: Saved, user: AuthUser, signal?: AbortSignal) =>
      serial(async () => {
        if (signal?.aborted) return
        await save(connection)
        if (signal?.aborted) return save(state.connection)
        set(connection, user)
      }),
    forget,
    // Asks the server whether the token still works, one check at a time. A revoked or expired token signs out only the
    // connection it was checked for; an unreachable server keeps it, since phones leave the network. A check that outlives
    // checkMs counts as unreachable, so a hung request never blocks the next one.
    check: () => {
      const { client, connection } = state
      if (!client || !connection || checking?.client === client) return
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), checkMs)
      checking = { client, controller }
      if (state.unreachable) set(connection, state.user)
      me(client, controller.signal)
        .then(
          (user) => {
            if (state.client === client) set(connection, user)
          },
          (error: unknown) => {
            if (error instanceof ApiError && error.kind === 'unauthorized') return forget(connection)
            if (state.client === client) set(connection, state.user, true)
          },
        )
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(timer)
          if (checking?.controller === controller) checking = null
        })
    },
  }
}
