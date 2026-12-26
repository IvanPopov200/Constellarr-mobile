import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createClient } from '@/api/client'
import type { ServerEvent } from '@/api/events'
import type { Movie } from '@/api/movies'

import { libraryPoll, useLiveProgress, useMovies, useSeriesList } from './queries'
import { usePlaybackSupported } from '@/ui/playback-support'

let mockLive = false
const mockFetch = jest.fn(async () => new Response('[]', { status: 200 }))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)

// The status words reach this module through the model; their pulse needs the native animation runtime.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
let mockListener: ((event: ServerEvent) => void) | undefined
jest.mock('@/session/live', () => ({ useLive: () => mockLive, usePollInterval: (ms: number) => (mockLive ? false : ms), useServerEvents: (listener: (event: ServerEvent) => void) => (mockListener = listener) }))
// The screen's navigation focus, which the test fires by hand.
const mockFocusEffects = new Set<() => void>()
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => mockFocusEffects.add(effect) }))
const focusScreen = () => mockFocusEffects.forEach((effect) => effect())
const mockSession = { connection: { minted: false }, readable: true, recheck: jest.fn() }
jest.mock('@/session/session', () => ({
  useApi: () => mockClient,
  useSession: () => ({ connection: mockSession.connection, can: () => mockSession.readable, recheck: mockSession.recheck }),
}))

// The interval TanStack polls this query with, as the mounted hook configured it.
async function pollOf(hook: () => unknown, key: readonly ['movies' | 'tv', 'list']) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  const { unmount } = await renderHook(hook, { wrapper })
  const interval = queries.getQueryCache().find({ queryKey: key })?.observers[0]?.options.refetchInterval
  await unmount()
  queries.clear()
  return interval
}

describe('library grids', () => {
  it.each([
    ['movies', useMovies, ['movies', 'list']],
    ['series', useSeriesList, ['tv', 'list']],
  ] as const)('poll the %s list only while the event stream is down', async (_, hook, key) => {
    mockLive = false
    expect(await pollOf(hook, key)).toBe(libraryPoll)
    mockLive = true
    expect(await pollOf(hook, key)).toBe(false)
  })
})

describe('usePlaybackSupported', () => {
  const answers = (...statuses: number[]) => statuses.forEach((status) => mockFetch.mockResolvedValueOnce(new Response('{}', { status })))

  async function mounted(queries: QueryClient) {
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>
    return renderHook(usePlaybackSupported, { wrapper })
  }

  beforeEach(() => mockFetch.mockClear())
  afterEach(() => mockFetch.mockReset())

  beforeEach(() => mockFocusEffects.clear())

  it('keeps Play disabled while asking, and asks again after a 404 when the next screen opens or the app returns', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    // The first answer waits until Play has been seen disabled, since mounting may already flush a settled fetch.
    let answer!: (response: Response) => void
    mockFetch.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)))
    answers(404, 200)
    const first = await mounted(queries)
    expect(first.result.current).toBeUndefined()
    answer(new Response('{}', { status: 404 }))
    await waitFor(() => expect(first.result.current).toBe('unsupported'))
    const next = await mounted(queries)
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
    expect(next.result.current).toBe('unsupported')
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await waitFor(() => expect(next.result.current).toBe('supported'))
    await mounted(queries)
    focusScreen()
    expect(mockFetch).toHaveBeenCalledTimes(3)
    queries.clear()
  })

  it('asks again after a refusal when a title already open comes back into view', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    answers(403, 200)
    const hook = await mounted(queries)
    await waitFor(() => expect(hook.result.current).toBe('forbidden'))
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await act(async () => focusScreen())
    await waitFor(() => expect(hook.result.current).toBe('supported'))
    expect(mockFetch).toHaveBeenCalledTimes(2)
    queries.clear()
  })

  it.each([
    ['a pasted token on an account that can read the library', false, true, 'forbidden'],
    ['a token this app minted', true, true, 'denied'],
    ['an account that lost library.read', false, false, 'denied'],
  ])('reads a refusal for %s as %s, and rechecks the account', async (_, minted, readable, support) => {
    Object.assign(mockSession, { connection: { minted }, readable })
    mockSession.recheck.mockClear()
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    answers(403)
    const hook = await mounted(queries)
    await waitFor(() => expect(hook.result.current).toBe(support))
    expect(mockSession.recheck).toHaveBeenCalledTimes(1)
    Object.assign(mockSession, { connection: { minted: false }, readable: true })
    queries.clear()
  })

  it('leaves Play to the player when the check cannot reach the server', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    mockFetch.mockRejectedValueOnce(new TypeError('Network request failed'))
    const hook = await mounted(queries)
    await waitFor(() => expect(hook.result.current).toBe('supported'))
    queries.clear()
  })
})

describe('useLiveProgress', () => {
  const movies = [{ id: 'm1', jobId: 'j1', status: 'downloading', progress: 10 }] as Movie[]
  const progress = (percent: number) => act(() => mockListener?.({ topic: 'progress', transfer: { topic: 'downloads', id: 'j1', state: 'downloading', percent, bytesPerSecond: 1, remainingSeconds: 1 } } as ServerEvent))

  it('lets a newer catalog answer supersede a live percentage, and drops it when the stream goes down', async () => {
    mockLive = true
    const hook = await renderHook(({ updatedAt }: { updatedAt: number }) => useLiveProgress(movies, updatedAt), { initialProps: { updatedAt: 1 } })
    await progress(10)
    expect(hook.result.current).toEqual({ j1: 10 })
    await hook.rerender({ updatedAt: 2 })
    expect(hook.result.current).toEqual({})
    await progress(85)
    expect(hook.result.current).toEqual({ j1: 85 })
    mockLive = false
    await hook.rerender({ updatedAt: 2 })
    expect(hook.result.current).toEqual({})
    mockLive = true
    await hook.rerender({ updatedAt: 2 })
    expect(hook.result.current).toEqual({})
    await hook.unmount()
  })
})
