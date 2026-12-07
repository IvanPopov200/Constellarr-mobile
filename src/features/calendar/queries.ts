import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { getCalendar } from '@/api/calendar'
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

// Windows of days starting today; each page param is a window's first day, so earlier and later windows never overlap.
export function useAgenda(today: string, enabled: boolean) {
  const api = useApi()
  return useInfiniteQuery({
    queryKey: ['calendar', 'agenda', today],
    queryFn: ({ pageParam, signal }) => getCalendar(api, pageParam, addDays(pageParam, windowDays - 1), signal),
    initialPageParam: today,
    getNextPageParam: (_last, _pages, from) => addDays(from, windowDays),
    getPreviousPageParam: (_first, _pages, from) => addDays(from, -windowDays),
    refetchInterval: usePollInterval(60_000),
    enabled,
  })
}
