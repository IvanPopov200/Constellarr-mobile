import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query'

import type { AuthUser } from '@/api/auth'
import type { ApiClient } from '@/api/client'
import { agendaOptions, keptWindows, loadWindow, refused } from '@/features/calendar/queries'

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

  it('starts no window while another load is in flight', () => {
    const query = { isFetching: true, fetchNextPage: jest.fn(), fetchPreviousPage: jest.fn() }
    loadWindow(query, true)
    loadWindow(query, false)
    expect(query.fetchNextPage).not.toHaveBeenCalled()
    expect(query.fetchPreviousPage).not.toHaveBeenCalled()
    loadWindow({ ...query, isFetching: false }, false)
    expect(query.fetchPreviousPage).toHaveBeenCalled()
  })
})
