import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createClient } from '@/api/client'
import type { Sections } from '@/features/home/home-model'
import { keys, useHome } from '@/features/home/queries'

// Requests never answer, so the cache holds only what the test put there.
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, (() => new Promise(() => undefined)) as unknown as typeof fetch)

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false, useServerEvents: () => undefined }))
jest.mock('@/session/session', () => ({ useApi: () => mockClient }))

const all: Sections = { jellyfin: true, alerts: true, downloads: true, recent: true, comingUp: true, requests: true }

it('drops what a section read from the cache once the account loses its permission', async () => {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } })
  queries.setQueryData(keys.alerts, [{ name: 'job_stuck' }])
  queries.setQueryData(keys.usenet, [{ id: 'u1' }])
  queries.setQueryData(keys.jellyfin, { continueWatching: [], nextUp: [] })
  queries.setQueryData(keys.explore, { rows: [], region: 'US', permissions: { approve: false, requestsWrite: false, libraryWrite: false } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  const { rerender, unmount } = await renderHook((sections: Sections) => useHome(sections, '2026-12-07'), { wrapper, initialProps: all })
  expect(queries.getQueryData(keys.alerts)).toBeDefined()
  expect(queries.getQueryData(keys.explore)).toBeDefined()

  await rerender({ ...all, alerts: false, downloads: false, recent: false })
  expect(queries.getQueryData(keys.alerts)).toBeUndefined()
  expect(queries.getQueryData(keys.usenet)).toBeUndefined()
  expect(queries.getQueryData(keys.explore)).toBeUndefined()
  expect(queries.getQueryData(keys.jellyfin)).toBeDefined()
  await unmount()
  queries.clear()
})
