import { createClient } from '@/api/client'
import { approveRequest, commentOnRequest, declineRequest, findAlbums, getRequest, listRequests, requestAlbum, type MediaRequest } from '@/api/requests'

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
  expect((await listRequests(client, { type: 'tv', provider: 'tt0944947' })).requests).toEqual([])
  expect(calls[0].url).toBe('http://nas:8080/api/v1/requests?type=tv&provider=tt0944947')
})

it('pages a group in server order in one request', async () => {
  const { client, calls } = server({ requests: [request({})] })
  await listRequests(client, { status: ['pending', 'approving'], limit: 41, offset: 40 })
  expect(calls.map((call) => decodeURIComponent(call.url))).toEqual(['http://nas:8080/api/v1/requests?status=pending,approving&limit=41&offset=40'])
})

it('reads a request with its comments and history, empty when the server sends none', async () => {
  const { client, calls } = server({ request: request({}), comments: null, events: null, canApprove: true, permissions: {} })
  expect(await getRequest(client, 'a/b')).toMatchObject({ comments: [], events: [] })
  expect(calls[0].url).toBe('http://nas:8080/api/v1/requests/a%2Fb')
})

it('sends approval choices, a decline reason, and comments to their own endpoints', async () => {
  const { client, calls } = server({ request: request({}) })
  await approveRequest(client, request({}), true)
  await declineRequest(client, 'r1', '  Already on a streaming service ')
  await commentOnRequest(client, 'r1', ' Next week? ')
  expect(calls.map(({ url, method, body }) => [method, new URL(url).pathname, body])).toEqual([
    ['GET', '/api/v1/requests/r1', undefined],
    ['POST', '/api/v1/requests/r1/approve', { search: 'manual' }],
    ['POST', '/api/v1/requests/r1/reject', { reason: 'Already on a streaming service' }],
    ['POST', '/api/v1/requests/r1/comments', { body: 'Next week?' }],
  ])
})

it('refuses to approve once another approver has saved other choices than the confirmation described', async () => {
  const saved = { monitored: false, monitorMode: 'none' }
  const { client, calls } = server({ request: request({ delivery: { phase: 'failed', available: false, approval: saved } }) })
  await expect(approveRequest(client, request({}))).rejects.toMatchObject({ kind: 'invalid', status: 409 })
  expect(calls.every(({ method }) => method === 'GET')).toBe(true)
  await approveRequest(client, request({ delivery: { phase: 'failed', available: false, approval: { ...saved } } }))
  expect(calls.at(-1)).toMatchObject({ method: 'POST', body: {} })
})

it.each([{ seasons: [] }, { seasons: [1, 2] }, { status: 'approving' as const }])('requires a new confirmation after a scope or status change %p', async (change) => {
  const shown = request({ mediaType: 'tv', seasons: [1] })
  const { client, calls } = server({ request: { ...shown, ...change } })
  await expect(approveRequest(client, shown, true)).rejects.toMatchObject({ status: 409 })
  expect(calls.map((call) => call.method)).toEqual(['GET'])
})

it('searches and requests albums against the discovery endpoints', async () => {
  const album = { title: 'Discovery', year: 2001, providerId: 'mb-1', poster: '/api/v1/cover.jpg' }
  const { client, calls } = server({ results: [album], id: 'r-album' })
  expect(await findAlbums(client, '  daft punk ')).toEqual([album])
  await requestAlbum(client, album)
  expect(calls.map(({ method, url, body }) => [method, decodeURIComponent(url), body])).toEqual([
    ['GET', 'http://nas:8080/api/v1/requests/discover?type=music&q=daft punk', undefined],
    ['POST', 'http://nas:8080/api/v1/requests', { mediaType: 'music', provider: 'music', providerId: 'mb-1', title: 'Discovery', year: 2001, poster: '/api/v1/cover.jpg' }],
  ])
})
