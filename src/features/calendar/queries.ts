import { infiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { AuthUser } from '@/api/auth'
import { getCalendar } from '@/api/calendar'
import type { ApiClient } from '@/api/client'
import { usePollInterval } from '@/session/live'
import { useApi } from '@/session/session'
import { addDays, isoDay, windowDays } from '@/features/calendar/agenda'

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

// One window loads at a time: starting another would cancel the one in flight, and a refresh already reloads them all.
export const loadWindow = (query: { isFetching: boolean; fetchNextPage: () => Promise<unknown>; fetchPreviousPage: () => Promise<unknown> }, later: boolean) =>
  query.isFetching ? undefined : later ? query.fetchNextPage() : query.fetchPreviousPage()
