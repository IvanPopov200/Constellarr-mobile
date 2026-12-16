import { createClient } from '@/api/client'
import { getMovie, grabMovieRelease, indexerFailures, listMovies, movieHistory, searchMovieReleases, type Release } from '@/api/movies'
import { subtitleDetail, subtitleJobs, videoStreams } from '@/api/subtitles'
import { getSeries, grabTvRelease, listSeries, searchTvReleases } from '@/api/tv'

// One stub server: each call answers the next queued body, and every request is recorded.
function server(...answers: unknown[]) {
  const calls: { method: string; url: string; body: unknown }[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ method: init.method ?? 'GET', url, body: init.body === undefined ? undefined : JSON.parse(init.body as string) })
    const answer = answers.shift()
    return typeof answer === 'number' ? new Response('{"error":"Nope"}', { status: answer }) : new Response(JSON.stringify(answer ?? null), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, client: createClient({ serverURL: 'http://nas:8080/', token: 't' }, fetcher) }
}

const release = { id: 'r1', decision: { allowed: false } } as Release

describe('movies', () => {
  it('reads null lists as empty', async () => {
    const { client, calls } = server(null, null, null)
    await expect(listMovies(client)).resolves.toEqual([])
    await expect(searchMovieReleases(client, 'm 1')).resolves.toEqual({ releases: [], failures: [] })
    await expect(movieHistory(client, 'm 1')).resolves.toEqual([])
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET http://nas:8080/api/v1/movies',
      'POST http://nas:8080/api/v1/movies/m%201/search',
      'GET http://nas:8080/api/v1/movies/m%201/history',
    ])
    expect(calls[1].body).toEqual({})
  })

  it('keeps the indexers a search could not ask, so a timeout is not taken for an empty search', async () => {
    const failures = [{ indexer: 'NZBGeek', error: 'timed out' }, { indexer: 'Drunken', error: 'rate limited', until: '2026-12-08T10:00:00Z' }]
    const fetcher = jest.fn(async () => new Response('[]', { status: 200, headers: { 'X-Indexer-Failures': encodeURIComponent(JSON.stringify(failures)) } })) as unknown as typeof fetch
    const client = createClient({ serverURL: 'http://nas:8080', token: 't' }, fetcher)
    await expect(searchMovieReleases(client, 'm1')).resolves.toEqual({ releases: [], failures })
    await expect(searchTvReleases(client, 's1', { season: 1, episode: 0 })).resolves.toEqual({ releases: [], failures })
  })

  it.each([
    [null, []],
    ['%5B%5D', []],
    ['not json', []],
    ['%7B%7D', []],
  ])('reads the failures header %p as %j', (header, failures) => {
    expect(indexerFailures(header)).toEqual(failures)
  })

  it('overrides the profile only for a release it rejected', async () => {
    const { client, calls } = server({}, {})
    await grabMovieRelease(client, 'm1', release)
    await grabMovieRelease(client, 'm1', { ...release, decision: { ...release.decision, allowed: true } })
    expect(calls.map((call) => call.body)).toEqual([
      { releaseId: 'r1', override: true },
      { releaseId: 'r1', override: false },
    ])
  })

  it('passes the server’s reason on failure', async () => {
    const { client } = server(404, 409)
    await expect(getMovie(client, 'gone')).rejects.toMatchObject({ kind: 'notFound', message: 'Nope' })
    await expect(searchMovieReleases(client, 'm1')).rejects.toMatchObject({ kind: 'invalid', status: 409 })
  })
})

describe('tv', () => {
  it('lists series and gives a detail its episodes even when the server sends none', async () => {
    const { client } = server(null, { id: 's1', episodes: null })
    await expect(listSeries(client)).resolves.toEqual([])
    await expect(getSeries(client, 's1')).resolves.toEqual({ id: 's1', episodes: [] })
  })

  it('searches and grabs for a target', async () => {
    const { client, calls } = server(null, {}, { ok: true })
    await expect(searchTvReleases(client, 's1', { season: 1, episode: 0 })).resolves.toEqual({ releases: [], failures: [] })
    await grabTvRelease(client, 's1', { season: 1, episode: 3 }, release)
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      ['POST', 'http://nas:8080/api/v1/tv/s1/search', { season: 1, episode: 0 }],
      ['POST', 'http://nas:8080/api/v1/tv/s1/grab', { season: 1, episode: 3, releaseId: 'r1', override: true }],
    ])
  })
})

it('only reads subtitle inventory, streams and recent job status', async () => {
  const video = { rootId: 'tv', path: 'Show/S01E01.mkv' }
  const { client, calls } = server({ video, sidecars: null, wanted: null, history: null, outputs: null }, null, null)
  await expect(subtitleDetail(client, 'episode', 'e/1')).resolves.toEqual({ video, sidecars: [], wanted: [], history: [], outputs: [] })
  await expect(videoStreams(client, 'episode', 'e/1')).resolves.toEqual([])
  await expect(subtitleJobs(client)).resolves.toEqual([])
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
    'GET http://nas:8080/api/v1/subtitles/episode/e%2F1',
    'GET http://nas:8080/api/v1/subtitles/episode/e%2F1/streams',
    'GET http://nas:8080/api/v1/subtitles/jobs?limit=50',
  ])
})
