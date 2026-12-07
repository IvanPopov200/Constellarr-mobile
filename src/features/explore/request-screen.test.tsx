import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createClient } from '@/api/client'
import type { MediaRequest } from '@/api/requests'

import { useLibraryEntry } from './request-screen'

const mockFetch = jest.fn(async () => new Response('{}', { status: 403 }))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
let mockReadable = true
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => ({ can: () => mockReadable }) }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

it('stops reading the library entry once library.read is revoked, even with its ID still cached', async () => {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const request = { mediaType: 'movie', providerId: 'tt1375666', libraryId: 'm1', delivery: { phase: 'pending', available: false } } as unknown as MediaRequest & { mediaType: 'movie' }
  queries.setQueryData(['explore', 'title', 'movie', 'tt1375666'], { card: { libraryId: 'm1' } })
  mockReadable = false
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useLibraryEntry(request), { wrapper })
  await waitFor(() => expect(hook.result.current).toEqual({ loading: false, entry: 'unreadable' }))
  expect(mockFetch).not.toHaveBeenCalled()
  queries.clear()
})
