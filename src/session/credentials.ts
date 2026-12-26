import { me, type AuthUser } from '@/api/auth'
import { ApiError, createClient, type ApiClient } from '@/api/client'
import type { Saved } from '@/session/storage'

// unreachable is true when the last account check could not reach the server, so the account is unknown, not loading.
export type Credentials = { connection: Saved | null; client: ApiClient | null; user: AuthUser | null; unreachable: boolean }

const checkMs = 15_000
const writeTries = 3

// A cancelled sign-in the keystore kept although asked again, so the next launch may open signed in with it.
export class UndoFailed extends Error {
  constructor() {
    super('This phone could not remove the cancelled sign-in, so the app may open signed in to that server next time. If it does, sign out from your account on Home.')
  }
}

// The connection in memory and in the keystore. Changes run one at a time, so a slow keystore write never lands after a
// newer change, and a check answered for a connection that has since been replaced changes nothing.
export function createCredentials(save: (connection: Saved | null) => Promise<void>, publish: (state: Credentials, switched: boolean) => void, retryMs = 500) {
  let state: Credentials = { connection: null, client: null, user: null, unreachable: false }
  let queue: Promise<unknown> = Promise.resolve()
  // again is set when a reason to ask arrives during a check, which may have read the account before that change.
  let checking: { client: ApiClient; controller: AbortController; again: boolean } | null = null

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
  // A keystore may refuse a write for a moment, so a write that undoes something is tried again before giving up.
  const persist = async (connection: Saved | null) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await save(connection)
      } catch (error) {
        if (attempt === writeTries) throw error
        await new Promise((resolve) => setTimeout(resolve, retryMs))
      }
    }
  }
  // Drops the connection at once, so nothing else runs with its token, then deletes it from the keystore in turn unless
  // a newer sign-in has been saved meanwhile. Resolves false when the keystore still holds it, so the next launch would
  // restore it; does nothing once that connection was replaced.
  const forget = (connection: Saved) => {
    if (state.connection !== connection) return Promise.resolve(true)
    set(null, null)
    return serial(async () => {
      if (!state.connection) await persist(null)
    }).then(
      () => true,
      () => false,
    )
  }

  // Asks the server whether the token still works, one check at a time; asking during a check asks once more after it.
  // A revoked or expired token signs out only the connection it was checked for; an unreachable server keeps it, since
  // phones leave the network. A check that outlives checkMs counts as unreachable, so a hung request never blocks the next.
  const check = () => {
    const { client, connection } = state
    if (!client || !connection) return
    if (checking?.client === client) return void (checking.again = true)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), checkMs)
    const current = (checking = { client, controller, again: false })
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
        if (checking !== current) return
        checking = null
        if (current.again) check()
      })
  }

  return {
    load: (connection: Saved | null) => set(connection, null),
    // A sign-in cancelled while its save was pending puts back what memory holds, so it never comes back on the next launch;
    // rejects with UndoFailed, even though cancelled, when the keystore keeps it.
    replace: (connection: Saved, user: AuthUser, signal?: AbortSignal) =>
      serial(async () => {
        if (signal?.aborted) return
        await save(connection)
        if (signal?.aborted)
          return persist(state.connection).catch(() => {
            throw new UndoFailed()
          })
        set(connection, user)
      }),
    forget,
    check,
  }
}
