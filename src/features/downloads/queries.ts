import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { getPolicy, getStorage, getTorrent, listDownloads, listTorrents, pauseAll, resumeAll, type Job, type TorrentJob } from '@/api/downloads'
import type { ServerEvent } from '@/api/events'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { patchJobs, patchTorrents } from '@/features/downloads/transfers'

// Usenet changes arrive on the downloads topic and torrent changes on torrents, so each list follows its own root.
export const keys = {
  usenet: ['downloads', 'queue'] as const,
  torrents: ['torrents', 'queue'] as const,
  torrent: (id: string) => ['torrents', 'detail', id] as const,
  policy: ['downloads', 'policy'] as const,
  storage: ['downloads', 'storage'] as const,
}

// Live figures land in the cached rows; a row the cache does not know yet reloads its list once.
export function applyProgress(queries: QueryClient, event: ServerEvent) {
  if (event.topic !== 'progress') return
  const { transfer } = event
  const usenet = transfer.topic === 'downloads'
  const key = usenet ? keys.usenet : keys.torrents
  const rows = queries.getQueryData<Job[] | TorrentJob[]>(key)
  if (!rows) return
  const next = usenet ? patchJobs(rows as Job[], transfer) : patchTorrents(rows as TorrentJob[], transfer)
  if (next) queries.setQueryData(key, next)
  else queries.invalidateQueries({ queryKey: key }, { cancelRefetch: false })
}

const pollMs = 3_000

export function useQueue() {
  const client = useApi()
  const queries = useQueryClient()
  const interval = usePollInterval(pollMs)
  useServerEvents((event) => applyProgress(queries, event))
  const usenet = useQuery({ queryKey: keys.usenet, queryFn: ({ signal }) => listDownloads(client, signal), refetchInterval: interval })
  const torrents = useQuery({ queryKey: keys.torrents, queryFn: ({ signal }) => listTorrents(client, signal), refetchInterval: interval })
  // The policy publishes no event of its own yet (backlog #29), so it refreshes with each downloads change and while polling.
  const policy = useQuery({ queryKey: keys.policy, queryFn: ({ signal }) => getPolicy(client, signal), refetchInterval: interval })
  return { usenet, torrents, policy }
}

export function useStorage() {
  const client = useApi()
  const { can } = useSession()
  return useQuery({ queryKey: keys.storage, queryFn: ({ signal }) => getStorage(client, signal), enabled: can('settings.read') })
}

export function useTorrentDetail(id: string, enabled: boolean) {
  const client = useApi()
  return useQuery({ queryKey: keys.torrent(id), queryFn: ({ signal }) => getTorrent(client, id, signal), enabled, refetchInterval: usePollInterval(5_000) })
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
