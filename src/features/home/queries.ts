import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef } from 'react'

import { firingAlerts } from '@/api/operations'
import { getCalendar } from '@/api/calendar'
import { deviceRegion, getExplore } from '@/api/discovery'
import type { ServerEvent } from '@/api/events'
import { getJellyfinRows } from '@/api/home'
import { listMovies } from '@/api/movies'
import { listRequests } from '@/api/requests'
import { applyProgress, transferKeys, transferLoaders } from '@/api/transfer-progress'
import { listSeries } from '@/api/tv'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi } from '@/session/session'
import { addDays, upcomingDays, type Sections } from '@/features/home/home-model'

const region = deviceRegion()

// Lists another tab also reads share its key and loader, so both read one cache; the rest start with 'home'.
export const keys = {
  jellyfin: ['home', 'jellyfin'] as const,
  explore: ['explore', 'rows', region] as const,
  alerts: ['alerts', 'firing'] as const,
  ...transferKeys,
  movies: ['movies', 'list'] as const,
  series: ['tv', 'list'] as const,
  comingUp: (today: string) => ['home', 'coming-up', today] as const,
  requests: ['home', 'requests'] as const,
}

// What each section reads, dropped from the cache once the account loses the permission, so it is not shown again.
const readBy: Record<keyof Sections, QueryKey[]> = {
  jellyfin: [keys.jellyfin],
  alerts: [keys.alerts],
  downloads: [keys.usenet, keys.torrents, keys.policy],
  recent: [keys.movies, keys.series, ['explore']],
  comingUp: [['home', 'coming-up']],
  requests: [keys.requests],
}

// Every section loads on its own, so the first paint never waits on the slowest one.
export function useHome(sections: Sections, today: string) {
  const client = useApi()
  const queries = useQueryClient()
  const downloadsPoll = usePollInterval(3_000)
  const slowPoll = usePollInterval(60_000)
  useServerEvents(useCallback((event: ServerEvent) => sections.downloads && applyProgress(queries, event), [queries, sections.downloads]))

  // The sections the account may not read, as one string so the cache is cleared only when that changes.
  const revoked = (Object.keys(readBy) as (keyof Sections)[]).filter((section) => !sections[section]).join()
  useEffect(() => {
    for (const section of revoked.split(',')) readBy[section as keyof Sections]?.forEach((queryKey) => queries.removeQueries({ queryKey }))
  }, [queries, revoked])

  const jellyfin = useQuery({ queryKey: keys.jellyfin, queryFn: ({ signal }) => getJellyfinRows(client, signal), enabled: sections.jellyfin })
  // Shares the Explore tab's cache key so Home's spotlight and Trending rail cost no extra request.
  const explore = useQuery({ queryKey: keys.explore, queryFn: ({ signal }) => getExplore(client, region, signal), enabled: sections.recent })
  const alerts = useQuery({ queryKey: keys.alerts, queryFn: ({ signal }) => firingAlerts(client, signal), enabled: sections.alerts, refetchInterval: slowPoll })
  const usenet = useQuery({ queryKey: keys.usenet, queryFn: ({ signal }) => transferLoaders.usenet(client, signal), enabled: sections.downloads, refetchInterval: downloadsPoll })
  const torrents = useQuery({ queryKey: keys.torrents, queryFn: ({ signal }) => transferLoaders.torrents(client, signal), enabled: sections.downloads, refetchInterval: downloadsPoll })
  const policy = useQuery({ queryKey: keys.policy, queryFn: ({ signal }) => transferLoaders.policy(client, signal), enabled: sections.downloads, refetchInterval: downloadsPoll })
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

  const all = { jellyfin, explore, alerts, usenet, torrents, policy, movies, series, comingUp, requests }
  const refresh = () => Promise.all(Object.values(all).filter((query) => query.isEnabled).map((query) => query.refetch()))
  return { ...all, refresh }
}
