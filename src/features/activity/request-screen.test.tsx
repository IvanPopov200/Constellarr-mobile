import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, type AlertButton } from 'react-native'

import { createClient } from '@/api/client'
import { recheckOnRefusal } from '@/session/watch'

import { RequestScreen } from './request-screen'

const mockFetch = jest.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status: 403 }))
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
let mockWritable = true
let mockParams: Record<string, string> = { id: 'r1' }
const mockPush = jest.fn()
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => ({ can: (p: string) => p !== 'library.write' || mockWritable }) }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => mockParams, useRouter: () => ({ push: mockPush }) }))

beforeEach(() => {
  mockFetch.mockClear()
  mockWritable = true
  mockParams = { id: 'r1' }
  mockPush.mockClear()
})

const pending = { id: 'r1', userId: 'u2', userName: 'Sam', mediaType: 'movie', providerId: 'tt1375666', title: 'Inception', status: 'pending', libraryId: '', delivery: { phase: 'pending', available: false }, createdAt: '2026-01-01T00:00:00Z' }

// The request with the given saved approval, and answers for the writes; everything else is empty.
function serve(approval: () => object | undefined, writes: Record<string, () => Response>) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (init?.method === 'POST') return writes[path]()
    if (path === '/requests/r1') return new Response(JSON.stringify({ request: { ...pending, delivery: { ...pending.delivery, approval: approval() } }, comments: [], events: [], canApprove: true }))
    return new Response('null')
  })
}

async function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const recheck = jest.fn()
  const stop = recheckOnRefusal(queries, recheck)
  await render(
    <QueryClientProvider client={queries}>
      <RequestScreen />
    </QueryClientProvider>,
  )
  return { queries, recheck, settled: () => waitFor(() => expect(queries.isFetching()).toBe(0)), done: () => (stop(), queries.clear()) }
}

// Answers the open alert; the wait lets TanStack Query's batched notifications land inside act.
const press = (label: string) =>
  act(async () => {
    await (Alert.alert as jest.Mock).mock.calls.at(-1)[2].find((button: AlertButton) => button.text === label).onPress()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

it('never retries a failed approval from the old confirmation, and asks again from the reloaded form', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  // The server saved the choices, then failed to reach the library.
  let saved: object | undefined
  serve(() => saved, {
    '/requests/r1/approve': () => {
      saved = { monitored: true }
      return new Response('{"error":"Radarr could not be reached."}', { status: 502 })
    },
  })
  const { settled, done } = await open()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  // The confirmation stays open until answered, so the press is not awaited.
  void fireEvent.press(screen.getByText('Approve'))
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
  await press('Approve')
  expect(alert).toHaveBeenLastCalledWith('Approve failed', 'Radarr could not be reached.')
  await settled()
  expect(mockFetch.mock.calls.filter(([url, init]) => url.endsWith('/requests/r1') && init?.method === 'GET')).toHaveLength(3)
  // A new press confirms again, against the choices now saved, and no conflict is blamed on anyone.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  void fireEvent.press(screen.getByText('Approve'))
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(3))
  await press('Approve')
  expect(alert.mock.calls.map(([title]) => title)).toEqual(['Approve Inception?', 'Approve failed', 'Approve Inception?', 'Approve failed'])
  expect(mockFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2)
  await settled()
  done()
  alert.mockRestore()
})

it('checks the account again when a comment is refused, and keeps the reason on screen', async () => {
  serve(() => undefined, { '/requests/r1/comments': () => new Response('{"error":"Forbidden"}', { status: 403 }) })
  const { recheck, done } = await open()
  await fireEvent.changeText(await screen.findByLabelText('Add a comment'), 'Any news?')
  await fireEvent.press(screen.getByText('Send'))
  await waitFor(() => expect(recheck).toHaveBeenCalled())
  expect(await screen.findByText('Ask an administrator to add the permission to your role.')).toBeTruthy()
  done()
})

it('holds Approve while the reload after a failed approval also fails, until the request loads again', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  let reachable = true
  serve(() => undefined, {
    '/requests/r1/approve': () => {
      reachable = false
      return new Response('{"error":"Radarr could not be reached."}', { status: 502 })
    },
  })
  const fetchRequest = mockFetch.getMockImplementation()!
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!reachable && url.endsWith('/requests/r1') && init?.method !== 'POST') throw new TypeError('Network request failed')
    return fetchRequest(url, init)
  })
  const { settled, done } = await open()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  void fireEvent.press(screen.getByText('Approve'))
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
  await press('Approve')
  await settled()
  expect(screen.getByText('Approve and Decline wait until the request loads again.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled()
  reachable = true
  await fireEvent.press(screen.getByText('Reload'))
  await settled()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  expect(screen.queryByText('Approve and Decline wait until the request loads again.')).toBeNull()
  done()
  alert.mockRestore()
})

it('keeps approval available without library.write and sends only server defaults', async () => {
  mockWritable = false
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  serve(() => undefined, { '/requests/r1/approve': () => new Response(JSON.stringify({ ...pending, libraryId: 'm1' })) })
  const { settled, done } = await open()
  void fireEvent.press(await screen.findByText('Approve'))
  await waitFor(() => expect(alert).toHaveBeenCalled())
  expect(screen.queryByText('Approve and choose release')).toBeNull()
  await press('Approve')
  await settled()
  expect(mockFetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body).toBe('{}')
  expect(mockPush).not.toHaveBeenCalled()
  done()
  alert.mockRestore()
})

it('approves manually only after confirmation and opens the library entry to choose a release', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  serve(() => undefined, { '/requests/r1/approve': () => new Response(JSON.stringify({ ...pending, libraryId: 'm1' })) })
  const { settled, done } = await open()
  void fireEvent.press(await screen.findByText('Approve and choose release'))
  await waitFor(() => expect(alert).toHaveBeenCalled())
  expect(mockFetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
  await press('Approve')
  await settled()
  expect(mockFetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body).toBe('{"search":"manual"}')
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/manage', params: { kind: 'movie', id: 'm1', releases: '1' } })
  done()
  alert.mockRestore()
})

it('rejects approval when a live refresh widens the request while the confirmation alert is open', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  let current = { ...pending, mediaType: 'tv', title: 'Dark', seasons: [1] }
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (init?.method === 'POST') return new Response(JSON.stringify(current))
    if (path === '/requests/r1') return new Response(JSON.stringify({ request: current, comments: [], events: [], canApprove: true }))
    return new Response('null')
  })
  const { queries, settled, done } = await open()
  void fireEvent.press(await screen.findByText('Approve'))
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
  // Requester expands the pending request and a live refresh updates the screen before the alert is answered.
  current = { ...current, seasons: [1, 2] }
  await act(async () => {
    await queries.refetchQueries({ queryKey: ['requests', 'detail', 'r1'] })
  })
  await screen.findByText('Seasons 1, 2')
  await press('Approve')
  expect(alert).toHaveBeenLastCalledWith('Approve failed', expect.stringMatching(/changed/i))
  expect(mockFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
  await settled()
  done()
  alert.mockRestore()
})

it('opens at the reason when the list’s Decline leads here, and declines nothing before it is given', async () => {
  serve(() => undefined, {})
  mockParams = { id: 'r1', decline: '1' }
  const { settled, done } = await open()
  expect(await screen.findByRole('button', { name: 'Decline request' })).toBeDisabled()
  await settled()
  expect(mockFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
  done()
})
