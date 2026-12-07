import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useCallback, useRef } from 'react'

import { firingAlerts } from '@/api/alerts'
import { getCalendar } from '@/api/calendar'
import { getPolicy, listDownloads, listTorrents, type Job, type TorrentJob } from '@/api/downloads'
import type { ServerEvent } from '@/api/events'
import { getJellyfinRows } from '@/api/home'
import { listMovies } from '@/api/movies'
import { listRequests } from '@/api/requests'
import { listSeries } from '@/api/tv'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi } from '@/session/session'
import { addDays, upcomingDays, withProgress, type Sections } from '@/features/home/home-model'

// Lists another tab also reads share its key and loader, so both read one cache; the rest start with 'home'.
export const keys = {
  jellyfin: ['home', 'jellyfin'] as const,
  alerts: ['alerts', 'firing'] as const,
  usenet: ['downloads', 'queue'] as const,
  torrents: ['torrents', 'queue'] as const,
  policy: ['downloads', 'policy'] as const,
  movies: ['movies', 'list'] as const,
  series: ['tv', 'list'] as const,
  comingUp: (today: string) => ['home', 'coming-up', today] as const,
  requests: ['home', 'requests'] as const,
}

// Live figures land in the cached rows; a row the cache does not know yet reloads its list once.
export function applyProgress(queries: QueryClient, event: ServerEvent) {
  if (event.topic !== 'progress') return
  const key = event.transfer.topic === 'downloads' ? keys.usenet : keys.torrents
  const rows = queries.getQueryData<(Job | TorrentJob)[]>(key)
  if (!rows) return
  const next = withProgress(rows, event.transfer)
  if (next) queries.setQueryData(key, next)
  else queries.invalidateQueries({ queryKey: key }, { cancelRefetch: false })
}

// Every section loads on its own, so the first paint never waits on the slowest one.
export function useHome(sections: Sections, today: string) {
  const client = useApi()
  const queries = useQueryClient()
  const downloadsPoll = usePollInterval(3_000)
  const slowPoll = usePollInterval(60_000)
  useServerEvents(useCallback((event: ServerEvent) => sections.downloads && applyProgress(queries, event), [queries, sections.downloads]))

  const jellyfin = useQuery({ queryKey: keys.jellyfin, queryFn: ({ signal }) => getJellyfinRows(client, signal), enabled: sections.jellyfin })
  const alerts = useQuery({ queryKey: keys.alerts, queryFn: ({ signal }) => firingAlerts(client, signal), enabled: sections.alerts, refetchInterval: slowPoll })
  const usenet = useQuery({ queryKey: keys.usenet, queryFn: ({ signal }) => listDownloads(client, signal), enabled: sections.downloads, refetchInterval: downloadsPoll })
  const torrents = useQuery({ queryKey: keys.torrents, queryFn: ({ signal }) => listTorrents(client, signal), enabled: sections.downloads, refetchInterval: downloadsPoll })
  const policy = useQuery({ queryKey: keys.policy, queryFn: ({ signal }) => getPolicy(client, signal), enabled: sections.downloads, refetchInterval: downloadsPoll })
  const movies = useQuery({ queryKey: keys.movies, queryFn: ({ signal }) => listMovies(client, signal), enabled: sections.recent })
  const series = useQuery({ queryKey: keys.series, queryFn: ({ signal }) => listSeries(client, signal), enabled: sections.recent })
  const comingUp = useQuery({
    queryKey: keys.comingUp(today),
    queryFn: ({ signal }) => getCalendar(client, today, addDays(today, upcomingDays - 1), signal),
    enabled: sections.comingUp,
    refetchInterval: slowPoll,
  })
  const requests = useQuery({ queryKey: keys.requests, queryFn: ({ signal }) => listRequests(client, {}, signal), enabled: sections.requests })

  // Watching moves Continue watching on, and no server event says so, so coming back to Home reloads the rows.
  const shown = useRef(false)
  useFocusEffect(
    useCallback(() => {
      if (shown.current && sections.jellyfin) queries.invalidateQueries({ queryKey: keys.jellyfin })
      shown.current = true
    }, [queries, sections.jellyfin]),
  )

  const all = { jellyfin, alerts, usenet, torrents, policy, movies, series, comingUp, requests }
  const refresh = () => Promise.all(Object.values(all).filter((query) => query.isEnabled).map((query) => query.refetch()))
  return { ...all, refresh }
}
