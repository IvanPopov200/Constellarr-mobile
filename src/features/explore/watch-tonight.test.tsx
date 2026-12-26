import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'

import { createClient } from '@/api/client'
import type { Movie } from '@/api/movies'
import { WatchTonight } from '@/features/explore/watch-tonight'

const mockPush = jest.fn()
let mockUser = { id: 'u1', jellyfinId: 'jf-1', jellyfinRemoved: false }
let mockMinted = true
let responses: Record<string, (body?: unknown) => Response> = {}
const mockFetch = jest.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${new URL(url).pathname}`
  const handler = responses[key]
  return handler ? handler(init?.body ? JSON.parse(String(init.body)) : undefined) : new Response('{"error":"not found"}', { status: 404 })
})
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/player', () => jest.requireActual('@/player/route'))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/session', () => ({
  useApi: () => mockClient,
  useSession: () => ({ user: mockUser, connection: { minted: mockMinted } }),
}))

const readyMovie: Movie = {
  id: 'm1',
  metadata: {
    imdbId: 'tt0113277',
    title: 'Heat',
    year: 1995,
    type: 'movie',
    released: '1995-12-15',
    rating: 8.3,
    votes: 1000,
    runtime: 170,
    directors: null,
    cast: null,
    genres: ['Crime'],
    languages: null,
    countries: null,
    certification: '',
    poster: '',
    plot: '',
  },
  monitored: true,
  autoDownload: true,
  profileId: 'p1',
  rootId: 'r1',
  tags: null,
  collection: '',
  files: [{ rootId: 'r1', path: '/movies/Heat.mkv', size: 100, quality: '1080p', score: 1, importedAt: '2026-12-01T00:00:00Z' }],
  status: 'available',
  addedAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  lastSearchAt: null,
  error: '',
}

let activeQueries: QueryClient | null = null
async function show(movies = [readyMovie]) {
  activeQueries?.clear()
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  activeQueries = queries
  await render(
    <QueryClientProvider client={queries}>
      <WatchTonight movies={movies} series={[]} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  mockUser = { id: 'u1', jellyfinId: 'jf-1', jellyfinRemoved: false }
  mockMinted = true
  responses = {}
})

afterEach(() => {
  activeQueries?.clear()
  activeQueries = null
})

it('picks library titles from mood presets and custom prompts and opens playback for linked movies', async () => {
  let lastBody: unknown
  responses = {
    'GET /api/v1/ai/status': () => new Response(JSON.stringify({ configured: true })),
    'POST /api/v1/home/watch-tonight': (body) => {
      lastBody = body
      return new Response(
        JSON.stringify({
          unwatchedOnly: true,
          poolSize: 8,
          picks: [{ libraryId: 'm1', mediaType: 'movie', title: 'Heat', year: 1995, runtime: 170, rating: 8.3, poster: '/api/v1/movies/m1/poster', reason: 'Tense heist classic' }],
        }),
      )
    },
  }
  await show()
  await fireEvent.press(await screen.findByText('Under 100 minutes'))
  expect(await screen.findByText('Tense heist classic')).toBeTruthy()
  expect(lastBody).toEqual({ mood: 'tight, engaging watch', maxMins: 100 })

  await fireEvent.press(screen.getByLabelText('Play Heat'))
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/player', params: { kind: 'movie', id: 'm1' } })

  await fireEvent.press(screen.getByText('Describe it…'))
  await fireEvent.changeText(screen.getByLabelText('Describe what you feel like watching'), 'rainy night neo-noir')
  await fireEvent.press(screen.getByText('Pick'))
  await waitFor(() => expect(lastBody).toEqual({ prompt: 'rainy night neo-noir' }))
})

it('stays hidden when AI is unavailable', async () => {
  responses = { 'GET /api/v1/ai/status': () => new Response(JSON.stringify({ configured: false })) }
  await show()
  await waitFor(() => expect(mockFetch).toHaveBeenCalled())
  await waitFor(() => expect(activeQueries?.isFetching()).toBe(0))
  expect(screen.queryByText('What should I watch tonight?')).toBeNull()
})

it('does not query AI status when no playable files exist', async () => {
  await show([{ ...readyMovie, files: [] }])
  expect(mockFetch).not.toHaveBeenCalled()
})
