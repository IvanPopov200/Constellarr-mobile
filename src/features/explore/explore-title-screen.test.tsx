import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react-native'

import { createClient } from '@/api/client'

import { ExploreScreen } from './explore-screen'
import { ExploreTitleScreen } from './explore-title-screen'

const mockFetch = jest.fn(async () => new Response('{}'))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
const mockSession = { user: { id: 'u1', permissions: ['requests.read'] } as object | null, unreachable: false, recheck: jest.fn(), can: (permission: string) => (mockSession.user as { permissions: string[] } | null)?.permissions.includes(permission) ?? false }
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => mockSession }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/player', () => ({}))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ type: 'movie', tmdbId: '27205' }), useRouter: () => ({}) }))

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

it.each([
  ['a title page', <ExploreTitleScreen key="title" />],
  ['Explore', <ExploreScreen key="explore" />],
])('waits for the account before %s fetches anything, and says when the server cannot be reached', async (_, page) => {
  const signedIn = mockSession.user
  mockSession.user = null
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await render(<QueryClientProvider client={queries}>{page}</QueryClientProvider>)
  expect(screen.getByLabelText('Loading')).toBeTruthy()
  expect(screen.queryByText('You don’t have access to Explore')).toBeNull()
  await view.unmount()
  mockSession.unreachable = true
  await render(<QueryClientProvider client={queries}>{page}</QueryClientProvider>)
  expect(screen.getByText('Try again')).toBeTruthy()
  expect(mockFetch).not.toHaveBeenCalled()
  Object.assign(mockSession, { user: signedIn, unreachable: false })
  queries.clear()
})
