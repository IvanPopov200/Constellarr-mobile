import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query'
import { waitFor } from '@testing-library/react-native'

import type { AuthUser } from '@/api/auth'
import type { ApiClient } from '@/api/client'
import { addDays, windowDays } from '@/features/activity/agenda'
import { agendaOptions, keptWindows, loadedRange, loadWindow, refused, todayLoaded } from '@/features/activity/agenda-queries'
import { refreshQueries } from '@/session/watch'

// Statuses come from a module that also draws the pulsing dot, which needs the native animation runtime.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))

describe('refused', () => {
  const user = (permissions: string[]) => ({ permissions }) as AuthUser

  it('treats an account not yet known, as on an offline cold start, as pending rather than refused', () => {
    expect(refused(null)).toBe(false)
  })

  it('refuses only a known account without library.read', () => {
    expect(refused(user([]))).toBe(true)
    expect(refused(user(['library.read']))).toBe(false)
  })
})

describe('agenda windows', () => {
  it('keeps a bounded number of windows, so a refresh reloads at most that many', async () => {
    const get = jest.fn(async () => ({ entries: [], sources: [], from: '', to: '' }))
    const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
    const observer = new InfiniteQueryObserver(queries, agendaOptions({ get } as unknown as ApiClient, '2026-12-07'))
    const unsubscribe = observer.subscribe(() => undefined)
    await observer.refetch()
    for (let window = 0; window < 10; window++) await observer.fetchNextPage()
    expect(observer.getCurrentResult().data?.pages).toHaveLength(keptWindows)
    get.mockClear()
    await observer.refetch()
    expect(get).toHaveBeenCalledTimes(keptWindows)
    unsubscribe()
  })

  const agenda = () => {
    const get = jest.fn(async (_path: string, _options: { signal: AbortSignal }) => ({ entries: [], sources: [], from: '', to: '' }))
    const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
    const observer = new InfiniteQueryObserver(queries, agendaOptions({ get } as unknown as ApiClient, '2026-12-07'))
    return { get, queries, observer, unsubscribe: observer.subscribe(() => undefined) }
  }

  it('lets a window that is loading finish when another is asked for from the same render', async () => {
    const { get, observer, unsubscribe } = agenda()
    await observer.refetch()
    get.mockClear()
    await Promise.all([loadWindow(observer, true), loadWindow(observer, false)])
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0][1].signal.aborted).toBe(false)
    expect(observer.getCurrentResult().data?.pageParams).toEqual(['2026-12-07', addDays('2026-12-07', windowDays)])
    unsubscribe()
  })

  it('lets a window that is loading finish before a refresh reloads every window, rather than cancelling it', async () => {
    const { get, queries, observer, unsubscribe } = agenda()
    await observer.refetch()
    let answer!: () => void
    get.mockImplementationOnce((_path, _options) => new Promise((resolve) => (answer = () => resolve({ entries: [], sources: [], from: '', to: '' }))))
    get.mockClear()
    const paging = loadWindow(observer, true)
    const refreshed = refreshQueries(queries, { queryKey: ['calendar', 'agenda', '2026-12-07'], exact: true })
    await Promise.resolve()
    expect(get).toHaveBeenCalledTimes(1)
    answer()
    await Promise.all([paging, refreshed])
    expect(get.mock.calls[0][1].signal.aborted).toBe(false)
    // The new window, then both windows again.
    expect(get).toHaveBeenCalledTimes(3)
    expect(observer.getCurrentResult().data?.pageParams).toEqual(['2026-12-07', addDays('2026-12-07', windowDays)])
    unsubscribe()
  })

  it('starts again from today when paging has dropped it, and keeps loaded windows that hold it', async () => {
    const { queries, observer, unsubscribe } = agenda()
    await observer.refetch()
    await observer.fetchNextPage()
    expect(todayLoaded(queries, '2026-12-07', observer.getCurrentResult().data!.pageParams)).toBe(true)
    for (let window = 0; window < keptWindows; window++) await observer.fetchNextPage()
    expect(loadedRange(observer.getCurrentResult().data!.pageParams).from > '2026-12-07').toBe(true)
    expect(todayLoaded(queries, '2026-12-07', observer.getCurrentResult().data!.pageParams)).toBe(false)
    await waitFor(() => expect(observer.getCurrentResult().data?.pageParams).toEqual(['2026-12-07']))
    unsubscribe()
  })
})
