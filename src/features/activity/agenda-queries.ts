import { infiniteQueryOptions, useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { AuthUser } from '@/api/auth'
import { getCalendar } from '@/api/calendar'
import type { ApiClient } from '@/api/client'
import { usePollInterval } from '@/session/live'
import { useApi } from '@/session/session'
import { addDays, isoDay, windowDays } from '@/features/activity/agenda'

// The local day, moving on at midnight while the screen stays open.
export function useToday() {
  const [today, setToday] = useState(() => isoDay(new Date()))
  useEffect(() => {
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const timer = setTimeout(() => setToday(isoDay(new Date())), midnight.getTime() - now.getTime() + 1000)
    return () => clearTimeout(timer)
  }, [today])
  return today
}

// Unknown until /auth/me answers, which an offline cold start never does; only a known account without the permission is refused.
export const refused = (user: AuthUser | null) => user !== null && !user.permissions.includes('library.read')

// A refresh reloads every loaded window in turn, so the agenda keeps at most this many, dropping the far end.
export const keptWindows = 6

export const agendaOptions = (api: ApiClient, today: string) =>
  infiniteQueryOptions({
    queryKey: ['calendar', 'agenda', today],
    queryFn: ({ pageParam, signal }) => getCalendar(api, pageParam, addDays(pageParam, windowDays - 1), signal),
    initialPageParam: today,
    getNextPageParam: (_last, _pages, from) => addDays(from, windowDays),
    getPreviousPageParam: (_first, _pages, from) => addDays(from, -windowDays),
    maxPages: keptWindows,
  })

// Windows of days starting today; each page param is a window's first day, so earlier and later windows never overlap.
export function useAgenda(today: string, enabled: boolean) {
  return useInfiniteQuery({ ...agendaOptions(useApi(), today), refetchInterval: usePollInterval(60_000), enabled })
}

type Paging = (options: { cancelRefetch: boolean }) => Promise<unknown>

// One window loads at a time: a request made while anything is loading joins it instead of cancelling it, and a refresh
// already reloads every window.
export const loadWindow = (query: { fetchNextPage: Paging; fetchPreviousPage: Paging }, later: boolean) =>
  later ? query.fetchNextPage({ cancelRefetch: false }) : query.fetchPreviousPage({ cancelRefetch: false })

// The days the loaded windows cover; each page param is a window's first day.
export const loadedRange = (pageParams: unknown[]) => ({ from: pageParams[0] as string, to: addDays(pageParams.at(-1) as string, windowDays - 1) })

// True when today's rows are loaded; otherwise paging has dropped them, so the agenda starts again from today.
export function todayLoaded(queries: QueryClient, today: string, pageParams: unknown[]) {
  const { from, to } = loadedRange(pageParams)
  if (from <= today && today <= to) return true
  void queries.resetQueries({ queryKey: ['calendar', 'agenda', today], exact: true })
  return false
}

// The week Activity shows, one request on its own rather than the agenda's windows.
export function useWeek(today: string, enabled: boolean) {
  const client = useApi()
  return useQuery({ queryKey: ['calendar', 'week', today], queryFn: ({ signal }) => getCalendar(client, today, addDays(today, 6), signal), enabled, refetchInterval: usePollInterval(60_000) })
}
