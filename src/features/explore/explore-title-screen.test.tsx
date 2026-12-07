import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react-native'

import { createClient } from '@/api/client'

import { ExploreScreen } from './explore-screen'
import { ExploreTitleScreen } from './explore-title-screen'

const mockFetch = jest.fn(async () => new Response('{}'))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
const mockSession = { user: { id: 'u1', permissions: ['requests.read'] } as object | null, can: (permission: string) => (mockSession.user as { permissions: string[] } | null)?.permissions.includes(permission) ?? false }
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => mockSession }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('expo-router', () => ({ Stack: { Screen: () => null, SearchBar: () => null }, useLocalSearchParams: () => ({ type: 'movie', tmdbId: '27205' }), useRouter: () => ({}) }))

it.each([
  ['a title page', <ExploreTitleScreen key="title" />],
  ['Explore', <ExploreScreen key="explore" />],
])('shows %s as not allowed once library.read is gone, and fetches nothing, even with it cached', async (_, page) => {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queries.setQueryData(['explore', 'title', 'movie', 27205], { card: { title: 'Inception', mediaType: 'movie', tmdbId: 27205 }, people: [] })
  await render(<QueryClientProvider client={queries}>{page}</QueryClientProvider>)
  expect(screen.getByText('You don’t have access to Explore')).toBeTruthy()
  expect(screen.queryByText('Inception')).toBeNull()
  expect(mockFetch).not.toHaveBeenCalled()
  queries.clear()
})
