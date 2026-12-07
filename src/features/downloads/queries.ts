import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'

import { getStorage, getTorrent, pauseAll, resumeAll } from '@/api/downloads'
import { applyProgress, transferKeys, transferLoaders } from '@/api/transfer-progress'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi, useSession } from '@/session/session'

export const keys = {
  ...transferKeys,
  torrent: (id: string) => ['torrents', 'detail', id] as const,
  storage: ['downloads', 'storage'] as const,
}

// Pull to refresh reloads only what the account may read; a manual refetch ignores enabled and would ask for a 403.
export const refetchEnabled = (...queries: Pick<UseQueryResult, 'isEnabled' | 'refetch'>[]) => Promise.all(queries.filter((query) => query.isEnabled).map((query) => query.refetch()))

const pollMs = 3_000

export function useQueue() {
  const client = useApi()
  const queries = useQueryClient()
  const interval = usePollInterval(pollMs)
  useServerEvents((event) => applyProgress(queries, event))
  const usenet = useQuery({ queryKey: keys.usenet, queryFn: ({ signal }) => transferLoaders.usenet(client, signal), refetchInterval: interval })
  const torrents = useQuery({ queryKey: keys.torrents, queryFn: ({ signal }) => transferLoaders.torrents(client, signal), refetchInterval: interval })
  // The policy publishes no event of its own yet (backlog #29), so it refreshes with each downloads change and while polling.
  const policy = useQuery({ queryKey: keys.policy, queryFn: ({ signal }) => transferLoaders.policy(client, signal), refetchInterval: interval })
  return { usenet, torrents, policy }
}

export function useStorage() {
  const client = useApi()
  const { can } = useSession()
  return useQuery({ queryKey: keys.storage, queryFn: ({ signal }) => getStorage(client, signal), enabled: can('settings.read') })
}

// Peers, per-file progress, upload, and seeding time have no event, so the open detail polls even while the stream is up.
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
