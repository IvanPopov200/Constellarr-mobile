import { me, type AuthUser } from '@/api/auth'
import { ApiError, createClient, type ApiClient, type Connection } from '@/api/client'

export type Credentials = { connection: Connection | null; client: ApiClient | null; user: AuthUser | null }

// The connection in memory and in the keystore. Changes run one at a time, so a slow keystore write never lands after a
// newer change, and a check answered for a connection that has since been replaced changes nothing.
export function createCredentials(save: (connection: Connection | null) => Promise<void>, publish: (state: Credentials, switched: boolean) => void) {
  let state: Credentials = { connection: null, client: null, user: null }
  let queue: Promise<unknown> = Promise.resolve()
  let checking: ApiClient | null = null

  const set = (connection: Connection | null, user: AuthUser | null) => {
    const switched = connection !== state.connection
    state = { connection, client: !switched ? state.client : connection && createClient(connection), user }
    publish(state, switched)
  }
  const serial = (task: () => Promise<void>) => {
    const run = queue.then(task)
    queue = run.catch(() => undefined)
    return run
  }

  return {
    load: (connection: Connection | null) => set(connection, null),
    replace: (connection: Connection | null, user: AuthUser | null) =>
      serial(async () => {
        await save(connection)
        set(connection, user)
      }),
    // Asks the server whether the token still works, one check at a time. A revoked or expired token signs out only the
    // connection it was checked for; an unreachable server keeps it, since phones leave the network.
    check: () => {
      const { client } = state
      if (!client || checking === client) return
      checking = client
      me(client)
        .then(
          (user) => {
            if (state.client === client) set(state.connection, user)
          },
          (error: unknown) => {
            if (!(error instanceof ApiError && error.kind === 'unauthorized')) return
            return serial(async () => {
              if (state.client !== client) return
              await save(null)
              set(null, null)
            })
          },
        )
        .catch(() => undefined)
        .finally(() => {
          if (checking === client) checking = null
        })
    },
  }
}
