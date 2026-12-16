import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'

import { createClient } from '@/api/client'
import type { ExploreCard } from '@/api/discovery'
import { confirm } from '@/ui/confirm'

import { RequestButton } from './request-button'

const mockFetch = jest.fn(async (_url: string, _init?: RequestInit) => new Response('{"requestId":"r"}'))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
const mockPush = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => ({ can: () => true }) }))
jest.mock('@/ui/confirm', () => ({ confirm: jest.fn(async ({ action }) => { await action(); return true }) }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const card: ExploreCard = { mediaType: 'tv', tmdbId: 1, title: 'The Lighthouse', overview: '', poster: '', backdrop: '', rating: 7 }
const seasons = [0, 1, 2, 3].map((number) => ({ number, name: String(number) }))
async function open(current: ExploreCard) {
  const queries = new QueryClient()
  await render(
    <QueryClientProvider client={queries}>
      <RequestButton card={current} seasons={seasons} />
    </QueryClientProvider>,
  )
  return () => queries.clear()
}

beforeEach(() => jest.clearAllMocks())

it('keeps individual selections sorted, excludes specials and opens the returned request', async () => {
  const done = await open(card)
  expect(screen.queryByText('Season 0')).toBeNull()
  await fireEvent.press(screen.getByText('Season 3'))
  await fireEvent.press(screen.getByText('Season 1'))
  await fireEvent.press(screen.getByText('Request title'))
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/requests/[id]', params: { id: 'r' } }))
  expect(JSON.parse(String(mockFetch.mock.calls[0][1]?.body))).toEqual({ mediaType: 'tv', tmdbId: 1, seasons: [1, 3], action: 'request' })
  done()
})

it('locks existing seasons and warns that expanding an approved request returns it to review', async () => {
  const done = await open({ ...card, requestId: 'r', requestStatus: 'approved', requestSeasons: [2] })
  expect(screen.getByRole('button', { name: 'Expand request' })).toBeDisabled()
  expect(screen.getByRole('checkbox', { name: /Season 2/ })).toBeDisabled()
  await fireEvent.press(screen.getByText('Whole series'))
  await fireEvent.press(screen.getByText('Expand request'))
  await waitFor(() => expect(mockPush).toHaveBeenCalled())
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/future seasons.*returns the request to review/) }))
  expect(JSON.parse(String(mockFetch.mock.calls[0][1]?.body))).toEqual({ mediaType: 'tv', tmdbId: 1, action: 'request' })
  done()
})
