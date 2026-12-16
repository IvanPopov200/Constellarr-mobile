import { ApiError, createClient } from '@/api/client'
import {
  candidatePoster,
  dismissPick,
  recommendations,
  refreshRecommendations,
  requestPick,
  tonightAvailable,
  visiblePicks,
  watchTonight,
  type Candidate,
  type TailoredView,
} from '@/api/recommendations'

type Call = { url: string; method: string; body?: unknown }

function server(routes: Record<string, unknown>) {
  const calls: Call[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    const path = new URL(url).pathname.replace('/api/v1', '')
    const answer = path in routes ? routes[path] : 404
    return typeof answer === 'number' ? new Response('{"error":"unavailable"}', { status: answer }) : new Response(JSON.stringify(answer), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher) }
}

const pick = (patch: Partial<Candidate> = {}): Candidate => ({
  title: 'Arrival',
  mediaType: 'movie',
  year: 2016,
  reason: 'Matches your sci-fi history',
  provider: 'tmdb',
  providerId: 'tt2543164',
  tmdbId: 329865,
  poster: '/api/v1/tmdb-image/w342/a.jpg',
  verified: true,
  accepted: false,
  ...patch,
})

describe('recommendations API', () => {
  it('treats 404 from older servers as unavailable and keeps real errors', async () => {
    const older = server({})
    expect(await recommendations(older.client, 'explore')).toBeNull()
    expect(await tonightAvailable(older.client)).toBe(false)

    const broken = server({ '/explore/tailored': 500, '/ai/status': 503 })
    await expect(recommendations(broken.client, 'explore')).rejects.toBeInstanceOf(ApiError)
    await expect(tonightAvailable(broken.client)).rejects.toBeInstanceOf(ApiError)
  })

  it('fetches, refreshes, requests, and dismisses picks using their original candidate index', async () => {
    const view: TailoredView = {
      aiConfigured: true,
      refreshing: false,
      signals: ['Your library'],
      recommendation: {
        id: 'rec/1',
        candidates: [pick({ verified: false }), pick({ title: 'Dark', mediaType: 'tv', tmdbId: 70523 }), pick({ accepted: true }), pick({ dismissed: true })],
      },
    }
    const { client, calls } = server({
      '/explore/tailored': view,
      '/music/recommendations/refresh': { ...view, recommendation: { id: 'm1', candidates: [pick({ mediaType: 'music', artist: 'Daft Punk' })] } },
      '/recommendations/rec%2F1/accept': { request: { id: 'req-1' }, recommendation: view.recommendation },
      '/recommendations/rec%2F1/dismiss': view.recommendation,
    })

    const loaded = await recommendations(client, 'explore')
    expect(loaded).not.toBeNull()
    expect(visiblePicks(loaded!, 'explore')).toEqual([{ candidate: view.recommendation!.candidates[1], index: 1 }])

    const refreshed = await refreshRecommendations(client, 'music')
    expect(visiblePicks(refreshed, 'music')).toHaveLength(1)

    const accepted = await requestPick(client, 'rec/1', 1)
    expect(accepted.request?.id).toBe('req-1')
    await dismissPick(client, 'rec/1', 1)

    expect(calls.map(({ method, url, body }) => [method, new URL(url).pathname, body])).toEqual([
      ['GET', '/api/v1/explore/tailored', undefined],
      ['POST', '/api/v1/music/recommendations/refresh', {}],
      ['POST', '/api/v1/recommendations/rec%2F1/accept', { action: 'request', candidate: 1 }],
      ['POST', '/api/v1/recommendations/rec%2F1/dismiss', { candidate: 1 }],
    ])
  })

  it('hides candidates when AI is off and builds fallback poster URLs for OMDb matches', () => {
    const view: TailoredView = { aiConfigured: false, refreshing: false, signals: [], recommendation: { id: 'r1', candidates: [pick()] } }
    expect(visiblePicks(view, 'explore')).toEqual([])
    expect(candidatePoster({ poster: '', provider: 'omdb', providerId: 'tt1375666' })).toBe('/api/v1/movie-poster?imdbId=tt1375666')
  })

  it('trims watch-tonight inputs, omits empty fields, and drops malformed picks', async () => {
    const { client, calls } = server({
      '/ai/status': { configured: true },
      '/home/watch-tonight': {
        unwatchedOnly: true,
        poolSize: 12,
        picks: [
          { libraryId: 'm1', mediaType: 'movie', title: 'Heat', poster: '', reason: 'Classic crime thriller' },
          { libraryId: '', mediaType: 'movie', title: 'Missing ID', poster: '', reason: '' },
          { libraryId: 'a1', mediaType: 'music', title: 'Ignored', poster: '', reason: '' },
        ],
      },
    })
    expect(await tonightAvailable(client)).toBe(true)
    const result = await watchTonight(client, { mood: '  tense ', prompt: '   ', maxMins: 100, mediaType: 'any' })
    expect(calls[1].body).toEqual({ mood: 'tense', maxMins: 100 })
    expect(result.picks).toHaveLength(1)
    expect(result.picks[0].libraryId).toBe('m1')
  })
})
