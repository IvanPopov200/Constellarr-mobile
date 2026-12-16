import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'

import { createClient } from '@/api/client'
import { AlbumDiscover } from '@/features/library/album-discover'

let mockPermissions: string[] = ['library.read', 'requests.read', 'requests.write']
const mockPush = jest.fn()
const mockFetch = jest.fn(async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname
  if (init?.method === 'POST' && path === '/api/v1/requests') return new Response(JSON.stringify({ id: 'req-album-1' }))
  return new Response(JSON.stringify({ results: [{ title: 'Discovery', year: 2001, providerId: 'mb-1', poster: '/api/v1/cover.jpg' }] }))
})
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/session', () => ({
  useApi: () => mockClient,
  useSession: () => ({ can: (permission: string) => mockPermissions.includes(permission) }),
}))
jest.mock('@/ui/confirm', () => ({
  confirm: jest.fn(async ({ action }) => {
    await action()
    return true
  }),
  notify: jest.fn(),
}))

let activeQueries: QueryClient | null = null
async function show() {
  activeQueries?.clear()
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  activeQueries = queries
  await render(
    <QueryClientProvider client={queries}>
      <AlbumDiscover />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPermissions = ['library.read', 'requests.read', 'requests.write']
})

afterEach(() => {
  activeQueries?.clear()
  activeQueries = null
})

it('searches MusicBrainz albums and sends a confirmed music request', async () => {
  await show()
  await fireEvent.changeText(screen.getByLabelText('Search albums and artists'), 'Daft Punk')
  await fireEvent.press(await screen.findByLabelText('Request Discovery'))
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/requests/[id]', params: { id: 'req-album-1' } }))
  const post = mockFetch.mock.calls.find(([, init]) => init?.method === 'POST')
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    mediaType: 'music',
    provider: 'music',
    providerId: 'mb-1',
    title: 'Discovery',
    year: 2001,
    poster: '/api/v1/cover.jpg',
  })
})

it('hides album requests without requests.write permission', async () => {
  mockPermissions = ['library.read']
  await show()
  expect(screen.queryByText('Request an album')).toBeNull()
})
