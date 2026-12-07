import type { QueryClient, QueryFilters } from '@tanstack/react-query'

import { ApiError, type ApiClient } from '@/api/client'
import { streamEvents, type ServerEvent } from '@/api/events'
import { staleAfter, type QueryRoot } from '@/api/query-keys'

// Only roots that follow server changes are refreshed after a gap; refetching 'playback' would open a new play session.
const followed = new Set<QueryRoot>(Object.values(staleAfter).flat())

type Watch = {
  client: ApiClient
  queries: QueryClient
  // True once a stream has opened before, so a later opening may have missed changes.
  opened: { current: boolean }
  onEvent: (event: ServerEvent) => void
  onConnected: (connected: boolean) => void
  // The account may have changed: the stream refused the token, or announced new permissions or a sign-out.
  recheck: () => void
  fetcher?: Parameters<typeof streamEvents>[4]
}

// Holds the event stream open, reconnecting with backoff, and marks the queries each change makes stale. Returns stop.
export function watchEvents({ client, queries, opened, onEvent, onConnected, recheck, fetcher }: Watch) {
  const controller = new AbortController()
  const pending = new Set<QueryRoot>()
  let flush: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let attempt = 0

  const refresh = (filters: QueryFilters) => void refreshQueries(queries, filters, controller.signal)
  const refreshAll = () => refresh({ predicate: (query) => followed.has(query.queryKey[0]) })
  // A burst of changes, such as a whole season importing, becomes one refetch per root.
  const markStale = (roots: QueryRoot[]) => {
    roots.forEach((root) => pending.add(root))
    flush ??= setTimeout(() => {
      flush = undefined
      pending.forEach((root) => refresh({ queryKey: [root] }))
      pending.clear()
    }, 250)
  }
  const onOpen = () => {
    attempt = 0
    onConnected(true)
    // Whatever changed while the stream was closed was never announced.
    if (opened.current) refreshAll()
    opened.current = true
  }
  const handle = (event: ServerEvent) => {
    onEvent(event)
    if (event.topic === 'resync') refreshAll()
    else if (event.topic === 'account' || event.topic === 'signed-out') recheck()
    else if (event.topic !== 'progress') markStale(staleAfter[event.topic])
  }
  const connect = () => {
    streamEvents(client, onOpen, handle, controller.signal, fetcher)
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.kind === 'unauthorized') recheck()
      })
      .finally(() => {
        // A stopped watcher already said it is closed; saying it again could land after its replacement opened.
        if (controller.signal.aborted) return
        onConnected(false)
        retry = setTimeout(connect, Math.min(30_000, 2_000 * 2 ** attempt++))
      })
  }
  connect()
  return () => {
    controller.abort()
    clearTimeout(retry)
    clearTimeout(flush)
    onConnected(false)
  }
}

// Refreshes what matches without cancelling a fetch under way, such as a calendar window loading: idle queries refetch at
// once, and each busy one finishes first and is then fetched again on its own, since it may have read before the change, so
// a slow query holds back only itself. Only a deliberate reset cancels paging.
export async function refreshQueries(queries: QueryClient, filters: QueryFilters, signal?: AbortSignal) {
  const busy = queries.getQueryCache().findAll(filters).filter((query) => query.state.fetchStatus !== 'idle')
  await Promise.all([
    queries.invalidateQueries({ ...filters, fetchStatus: 'idle' }),
    ...busy.map(async (query) => {
      await query.promise?.catch(() => undefined)
      if (!signal?.aborted) await queries.invalidateQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false })
    }),
  ])
}

// A query or write refused with 401 may mean the token was revoked, or only that Jellyfin refused; one refused with 403 may
// mean the account lost a permission. Either way the session asks the server again, so a revoked token signs out and screens re-gate.
export function recheckOnRefusal(queries: QueryClient, recheck: () => void) {
  const refused = (error: unknown) => error instanceof ApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden') && recheck()
  const stopQueries = queries.getQueryCache().subscribe((event) => event.type === 'updated' && event.action.type === 'error' && refused(event.action.error))
  const stopMutations = queries.getMutationCache().subscribe((event) => event.type === 'updated' && event.action.type === 'error' && refused(event.action.error))
  return () => {
    stopQueries()
    stopMutations()
  }
}
