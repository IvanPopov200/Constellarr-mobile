import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createClient } from '@/api/client'

import { libraryPoll, useMovies, useSeriesList } from './queries'

let mockLive = false
const mockFetch = jest.fn(async () => new Response('[]', { status: 200 }))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)

// The status words reach this module through the model; their pulse needs the native animation runtime.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/live', () => ({ usePollInterval: (ms: number) => (mockLive ? false : ms), useServerEvents: () => undefined }))
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => ({ can: () => true }) }))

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
