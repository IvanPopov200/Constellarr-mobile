import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'

import { createClient } from '@/api/client'
import type { TailoredView } from '@/api/recommendations'
import { Recommendations } from '@/ui/recommendations'

let mockPermissions: string[] = ['library.read', 'requests.read', 'requests.write']
let mockUserId = 'u1'
const mockPush = jest.fn()
let responses: Record<string, () => Response> = {}
const mockFetch = jest.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${new URL(url).pathname}`
  const handler = responses[key]
  return handler ? handler() : new Response('{"error":"not found"}', { status: 404 })
})
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/session', () => ({
  useApi: () => mockClient,
  useSession: () => ({ user: { id: mockUserId }, can: (permission: string) => mockPermissions.includes(permission) }),
}))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/ui/confirm', () => ({
  confirm: jest.fn(async ({ action }) => {
    await action()
    return true
  }),
  notify: jest.fn(),
}))

const sampleView = (overrides: Partial<TailoredView> = {}): TailoredView => ({
  aiConfigured: true,
  refreshing: false,
  signals: ['Your library'],
  recommendation: {
    id: 'rec-1',
    candidates: [
      {
        title: 'Arrival',
        mediaType: 'movie',
        year: 2016,
        reason: 'Thoughtful sci-fi match',
        provider: 'tmdb',
        providerId: 'tt2543164',
        tmdbId: 329865,
        poster: '',
        verified: true,
        accepted: false,
      },
      {
        title: 'Severance',
        mediaType: 'tv',
        year: 2022,
        reason: 'Smart mystery series',
        provider: 'tmdb',
        providerId: 'tt11280740',
        tmdbId: 95396,
        poster: '',
        verified: true,
        accepted: false,
      },
    ],
  },
  ...overrides,
})

let activeQueries: QueryClient | null = null

async function show(scope: 'explore' | 'music' = 'explore') {
  activeQueries?.clear()
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  activeQueries = queries
  await render(
    <QueryClientProvider client={queries}>
      <Recommendations scope={scope} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPermissions = ['library.read', 'requests.read', 'requests.write']
  mockUserId = 'u1'
  responses = {}
})

afterEach(() => {
  activeQueries?.clear()
  activeQueries = null
})

it('renders picks with reasons, sends TV to season selection, requests movies, and dismisses without resurrecting owned titles', async () => {
  const owned = { ...sampleView().recommendation!.candidates[0], title: 'Owned Classic', accepted: true }
  const view = sampleView({
    recommendation: { id: 'rec-1', candidates: [...sampleView().recommendation!.candidates, owned] },
  })
  responses = {
    'GET /api/v1/explore/tailored': () => new Response(JSON.stringify(view)),
    // The raw dismiss endpoint does not run ownership filtering, so owned comes back with accepted: false.
    'POST /api/v1/recommendations/rec-1/dismiss': () =>
      new Response(JSON.stringify({ id: 'rec-1', candidates: [view.recommendation!.candidates[0], { ...view.recommendation!.candidates[1], dismissed: true }, { ...owned, accepted: false }] })),
    'POST /api/v1/recommendations/rec-1/accept': () =>
      new Response(JSON.stringify({ request: { id: 'req-9' }, recommendation: { id: 'rec-1', candidates: [{ ...view.recommendation!.candidates[0], accepted: true }] } })),
  }
  await show('explore')
  expect(await screen.findByText('Thoughtful sci-fi match')).toBeTruthy()
  expect(screen.queryByLabelText('Request Owned Classic')).toBeNull()
  expect(screen.getByText('Choose seasons')).toBeTruthy()
  expect(screen.queryByLabelText('Request Severance')).toBeNull()

  await fireEvent.press(screen.getByLabelText('Dismiss Severance'))
  await waitFor(() => expect(screen.queryByLabelText('Dismiss Severance')).toBeNull())
  expect(screen.queryByLabelText('Request Owned Classic')).toBeNull()

  await fireEvent.press(screen.getByLabelText('Request Arrival'))
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/requests/[id]', params: { id: 'req-9' } }))
})

it('refreshes picks and shows a clear warning when rate-limited', async () => {
  responses = {
    'GET /api/v1/explore/tailored': () => new Response(JSON.stringify(sampleView({ recommendation: { id: 'empty', candidates: [] } }))),
    'POST /api/v1/explore/tailored/refresh': () => new Response(JSON.stringify({ error: 'wait before refreshing again' }), { status: 429 }),
  }
  await show('explore')
  await fireEvent.press(await screen.findByText('Generate picks'))
  expect(await screen.findByText('Could not refresh picks')).toBeTruthy()
})

it('renders nothing when AI is not configured', async () => {
  responses = { 'GET /api/v1/explore/tailored': () => new Response(JSON.stringify(sampleView({ aiConfigured: false }))) }
  await show('explore')
  await waitFor(() => expect(mockFetch).toHaveBeenCalled())
  await waitFor(() => expect(activeQueries?.isFetching()).toBe(0))
  expect(screen.queryByText('Picked for you')).toBeNull()
})

it('skips fetching when library.read is absent', async () => {
  mockPermissions = []
  await show('explore')
  expect(mockFetch).not.toHaveBeenCalled()
})
