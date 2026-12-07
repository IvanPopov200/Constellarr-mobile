import { createClient } from '@/api/client'
import { approveRequest, commentOnRequest, declineRequest, getRequest, latestRequestFor, listRequests, listRequestsIn, type MediaRequest } from '@/api/requests'

function server(answer: unknown) {
  const calls: { url: string; method: string; body?: unknown }[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    return new Response(JSON.stringify(answer), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher) }
}

const request = (patch: Partial<MediaRequest>): MediaRequest => ({
  id: 'r1',
  userId: 'u1',
  userName: 'Sam',
  mediaType: 'movie',
  provider: 'omdb',
  providerId: 'tt1375666',
  title: 'Inception',
  year: 2010,
  poster: '',
  status: 'pending',
  message: '',
  decisionNote: '',
  decidedBy: '',
  decidedByName: '',
  decidedAt: null,
  libraryId: '',
  delivery: { phase: 'searching', available: false },
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  ...patch,
})

it('lists requests with only the filters given and treats a missing list as empty', async () => {
  const { client, calls } = server({ requests: null, canApprove: false, permissions: {} })
  expect((await listRequests(client, { type: 'tv', q: 'tt0944947' })).requests).toEqual([])
  expect(calls[0].url).toBe('http://nas:8080/api/v1/requests?type=tv&q=tt0944947')
})

it('reads each state of a group from the server and merges them newest first', async () => {
  const answers: Record<string, MediaRequest[] | null> = {
    pending: [request({ id: 'p-new', createdAt: '2026-12-03T10:00:00Z' }), request({ id: 'p-old', createdAt: '2025-01-01T10:00:00Z' })],
    approving: [request({ id: 'a', status: 'approving', createdAt: '2026-12-02T10:00:00Z' })],
    rejected: null,
  }
  const urls: string[] = []
  const fetcher = jest.fn(async (url: string) => {
    urls.push(url)
    return new Response(JSON.stringify({ requests: answers[new URL(url).searchParams.get('status')!], canApprove: true, permissions: {} }), { status: 200 })
  }) as unknown as typeof fetch
  const client = createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher)
  const review = await listRequestsIn(client, ['pending', 'approving'])
  expect(urls).toEqual(['http://nas:8080/api/v1/requests?status=pending&limit=200', 'http://nas:8080/api/v1/requests?status=approving&limit=200'])
  expect(review.requests.map((item) => item.id)).toEqual(['p-new', 'a', 'p-old'])
  expect((await listRequestsIn(client, ['rejected'])).requests).toEqual([])
})

it('reads a request with its comments and history, empty when the server sends none', async () => {
  const { client, calls } = server({ request: request({}), comments: null, events: null, canApprove: true, permissions: {} })
  expect(await getRequest(client, 'a/b')).toMatchObject({ comments: [], events: [] })
  expect(calls[0].url).toBe('http://nas:8080/api/v1/requests/a%2Fb')
})

it('sends approval choices, a decline reason, and comments to their own endpoints', async () => {
  const { client, calls } = server({ request: request({}) })
  await approveRequest(client, 'r1', { monitored: true, monitorMode: 'future' }, undefined)
  await declineRequest(client, 'r1', '  Already on a streaming service ')
  await commentOnRequest(client, 'r1', ' Next week? ')
  expect(calls.map(({ url, method, body }) => [method, new URL(url).pathname, body])).toEqual([
    ['GET', '/api/v1/requests/r1', undefined],
    ['POST', '/api/v1/requests/r1/approve', { monitored: true, monitorMode: 'future' }],
    ['POST', '/api/v1/requests/r1/reject', { reason: 'Already on a streaming service' }],
    ['POST', '/api/v1/requests/r1/comments', { body: 'Next week?' }],
  ])
})

it('refuses to approve once another approver has saved other choices than the confirmation described', async () => {
  const saved = { monitored: false, monitorMode: 'none' }
  const { client, calls } = server({ request: request({ delivery: { phase: 'failed', available: false, approval: saved } }) })
  await expect(approveRequest(client, 'r1', {}, undefined)).rejects.toMatchObject({ kind: 'invalid', message: expect.stringMatching(/^Another approver changed the choices/) })
  await expect(approveRequest(client, 'r1', {}, { monitored: true, monitorMode: 'all' })).rejects.toMatchObject({ kind: 'invalid' })
  expect(calls.every(({ method }) => method === 'GET')).toBe(true)
  await approveRequest(client, 'r1', { rootId: 'r2' }, { ...saved })
  expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { rootId: 'r2' } })
})

describe('latestRequestFor', () => {
  const older = request({ id: 'old', status: 'rejected', createdAt: '2026-11-01T10:00:00Z' })
  const newer = request({ id: 'new', status: 'pending', createdAt: '2026-12-01T10:00:00.5Z' })
  it('picks the caller’s newest request for the title', () => {
    expect(latestRequestFor([newer, older], 'u1', 'movie', 'TT1375666')?.id).toBe('new')
  })
  it('ignores other people’s requests, other media types, and unknown titles', () => {
    expect(latestRequestFor([newer], 'u2', 'movie', 'tt1375666')).toBeUndefined()
    expect(latestRequestFor([newer], 'u1', 'tv', 'tt1375666')).toBeUndefined()
    expect(latestRequestFor([newer], 'u1', 'movie', undefined)).toBeUndefined()
  })
})
