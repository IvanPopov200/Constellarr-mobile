import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query'

import { getPolicy, getStorage, getTorrent, listDownloads, listTorrents, pauseAll, resumeAll, type Job, type TorrentJob } from '@/api/downloads'
import type { ServerEvent, Transfer as Progress } from '@/api/events'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { patchJobs, patchTorrents, replayProgress } from '@/features/downloads/transfers'

// Usenet changes arrive on the downloads topic and torrent changes on torrents, so each list follows its own root.
export const keys = {
  usenet: ['downloads', 'queue'] as const,
  torrents: ['torrents', 'queue'] as const,
  torrent: (id: string) => ['torrents', 'detail', id] as const,
  policy: ['downloads', 'policy'] as const,
  storage: ['downloads', 'storage'] as const,
}

// Progress heard by each list load in flight, replayed onto its response so an answer that started earlier never rolls rows back.
const listening = { downloads: new Set<Map<string, Progress>>(), torrents: new Set<Map<string, Progress>>() }

export async function loadWithProgress<T extends Job | TorrentJob>(topic: Progress['topic'], load: () => Promise<T[]>, apply: (rows: T[], progress: Progress) => T[] | undefined) {
  const heard = new Map<string, Progress>()
  listening[topic].add(heard)
  try {
    return replayProgress(await load(), heard.values(), apply)
  } finally {
    listening[topic].delete(heard)
  }
}

// A transfer missing from its list, such as an active torrent older than the server's latest 100, reloads it at most this often.
const unknownReloadMs = 30_000
const reloaded = new Map<string, number>()

// Live figures land in the cached rows; a row the cache does not know yet reloads its list, once per unknownReloadMs.
export function applyProgress(queries: QueryClient, event: ServerEvent, now = Date.now()) {
  if (event.topic !== 'progress') return
  const { transfer } = event
  listening[transfer.topic].forEach((heard) => heard.set(transfer.id, transfer))
  const usenet = transfer.topic === 'downloads'
  const key = usenet ? keys.usenet : keys.torrents
  const rows = queries.getQueryData<Job[] | TorrentJob[]>(key)
  if (!rows) return
  const next = usenet ? patchJobs(rows as Job[], transfer) : patchTorrents(rows as TorrentJob[], transfer)
  const id = `${transfer.topic}:${transfer.id}`
  if (next) queries.setQueryData(key, next)
  else if (now - (reloaded.get(id) ?? -Infinity) >= unknownReloadMs) {
    reloaded.set(id, now)
    queries.invalidateQueries({ queryKey: key }, { cancelRefetch: false })
  }
}

// Pull to refresh reloads only what the account may read; a manual refetch ignores enabled and would ask for a 403.
export const refetchEnabled = (...queries: Pick<UseQueryResult, 'isEnabled' | 'refetch'>[]) => Promise.all(queries.filter((query) => query.isEnabled).map((query) => query.refetch()))

const pollMs = 3_000

export function useQueue() {
  const client = useApi()
  const queries = useQueryClient()
  const interval = usePollInterval(pollMs)
  useServerEvents((event) => applyProgress(queries, event))
  const usenet = useQuery({ queryKey: keys.usenet, queryFn: ({ signal }) => loadWithProgress('downloads', () => listDownloads(client, signal), patchJobs), refetchInterval: interval })
  const torrents = useQuery({ queryKey: keys.torrents, queryFn: ({ signal }) => loadWithProgress('torrents', () => listTorrents(client, signal), patchTorrents), refetchInterval: interval })
  // The policy publishes no event of its own yet (backlog #29), so it refreshes with each downloads change and while polling.
  const policy = useQuery({ queryKey: keys.policy, queryFn: ({ signal }) => getPolicy(client, signal), refetchInterval: interval })
  return { usenet, torrents, policy }
}

export function useStorage() {
  const client = useApi()
  const { can } = useSession()
  return useQuery({ queryKey: keys.storage, queryFn: ({ signal }) => getStorage(client, signal), enabled: can('settings.read') })
}

// Peers, per-file progress, upload, and seeding time have no event (backlog), so the open detail polls even while the stream is up.
export function useTorrentDetail(id: string, enabled: boolean) {
  const client = useApi()
  return useQuery({ queryKey: keys.torrent(id), queryFn: ({ signal }) => getTorrent(client, id, signal), enabled, refetchInterval: 5_000 })
}

export function useQueuePause() {
  const client = useApi()
  const queries = useQueryClient()
  return useMutation({
    mutationFn: (paused: boolean) => (paused ? pauseAll(client) : resumeAll(client)),
    onSuccess: (policy) => {
      queries.setQueryData(keys.policy, policy)
      queries.invalidateQueries({ queryKey: ['downloads'] })
      queries.invalidateQueries({ queryKey: ['torrents'] })
    },
  })
}
