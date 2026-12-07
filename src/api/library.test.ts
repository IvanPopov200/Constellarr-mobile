import { createClient } from '@/api/client'
import { autoSearchMovie, deleteMovie, errorIndexerFailures, getMovie, grabMovieRelease, indexerFailures, listMovies, movieHistory, refreshMovie, searchMovieReleases, setMovieMonitored, type Movie, type Release } from '@/api/movies'
import { downloadSubtitle, finished, searchSubtitles, subtitleDetail, subtitleJob, videoStreams, type SubtitleResult } from '@/api/subtitles'
import { autoSearchTv, deleteSeries, getSeries, grabTvRelease, listSeries, monitorEpisodes, searchTvReleases, setSeriesMonitored } from '@/api/tv'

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

const movie = { id: 'm 1', monitored: true, files: null, metadata: { title: 'Heat' } } as unknown as Movie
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

  it('changes only monitoring, so another client’s profile, tags, and collection survive', async () => {
    const { client, calls } = server([{ ...movie, monitored: false }])
    await expect(setMovieMonitored(client, 'm 1', false)).resolves.toMatchObject({ id: 'm 1', monitored: false })
    expect(calls[0]).toEqual({ method: 'POST', url: 'http://nas:8080/api/v1/movies/bulk', body: { ids: ['m 1'], monitored: false } })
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

  it('says whether files go with a deleted movie', async () => {
    const { client, calls } = server({ ok: true }, { ok: true })
    await deleteMovie(client, 'm1', true)
    await deleteMovie(client, 'm1', false)
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(['DELETE http://nas:8080/api/v1/movies/m1?deleteFiles=true', 'DELETE http://nas:8080/api/v1/movies/m1?deleteFiles=false'])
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

  it('searches a movie automatically across grabbed, no-match, conflict, and indexer failures', async () => {
    const failures = [{ indexer: 'NZBGeek', error: 'rate limited' }]
    const headers = { 'X-Indexer-Failures': encodeURIComponent(JSON.stringify(failures)) }
    const job = { id: 'j1', protocol: 'usenet', releaseId: 'r1', title: 'Heat.1995.1080p', status: 'queued' }
    const responses = [
      new Response(JSON.stringify({ grabbed: 1, jobs: [job], considered: 5 }), { status: 202, headers }),
      new Response(JSON.stringify({ grabbed: 0, jobs: [], considered: 2, reason: 'No release qualifies among the 2 found; the best was rejected: wrong language.' }), { status: 200, headers }),
      new Response(JSON.stringify({ error: 'a download for this movie is already in progress' }), { status: 409 }),
      new Response(JSON.stringify({ error: 'every configured indexer failed' }), { status: 502, headers }),
    ]
    const calls: { method: string; url: string; body: unknown }[] = []
    const fetcher = jest.fn(async (url: string, init: RequestInit) => {
      calls.push({ method: init.method ?? 'GET', url, body: init.body === undefined ? undefined : JSON.parse(init.body as string) })
      return responses.shift()!
    }) as unknown as typeof fetch
    const client = createClient({ serverURL: 'http://nas:8080', token: 't' }, fetcher)

    await expect(autoSearchMovie(client, 'm 1')).resolves.toEqual({ grabbed: 1, jobs: [job], considered: 5, failures })
    await expect(autoSearchMovie(client, 'm 1')).resolves.toEqual({
      grabbed: 0,
      jobs: [],
      considered: 2,
      reason: 'No release qualifies among the 2 found; the best was rejected: wrong language.',
      failures,
    })
    await expect(autoSearchMovie(client, 'm 1')).rejects.toMatchObject({ kind: 'invalid', status: 409, message: 'a download for this movie is already in progress' })
    const failed = await autoSearchMovie(client, 'm 1').catch((error: unknown) => error)
    expect(failed).toMatchObject({ kind: 'server', status: 502, message: 'every configured indexer failed' })
    expect(errorIndexerFailures(failed)).toEqual(failures)
    expect(calls[0]).toEqual({ method: 'POST', url: 'http://nas:8080/api/v1/movies/m%201/search/auto', body: {} })
  })

  it('passes the server’s reason on failure', async () => {
    const { client } = server(404, 409)
    await expect(getMovie(client, 'gone')).rejects.toMatchObject({ kind: 'notFound', message: 'Nope' })
    await expect(refreshMovie(client, 'm1')).rejects.toMatchObject({ kind: 'invalid', status: 409 })
  })
})

describe('tv', () => {
  it('lists series and gives a detail its episodes even when the server sends none', async () => {
    const { client } = server(null, { id: 's1', episodes: null })
    await expect(listSeries(client)).resolves.toEqual([])
    await expect(getSeries(client, 's1')).resolves.toEqual({ id: 's1', episodes: [] })
  })

  it('changes only series monitoring, so another client’s profile and tags survive', async () => {
    const { client, calls } = server([{ id: 's1', monitored: false }])
    await expect(setSeriesMonitored(client, 's1', false)).resolves.toEqual({ id: 's1', monitored: false })
    expect(calls[0]).toEqual({ method: 'POST', url: 'http://nas:8080/api/v1/tv/bulk', body: { ids: ['s1'], monitored: false } })
  })

  it('monitors a season or chosen episodes', async () => {
    const { client, calls } = server({}, {})
    await monitorEpisodes(client, 's1', { season: 2 }, true)
    await monitorEpisodes(client, 's1', { episodeIds: ['e1'] }, false)
    expect(calls.map((call) => [call.url, call.body])).toEqual([
      ['http://nas:8080/api/v1/tv/s1/monitor', { season: 2, monitored: true }],
      ['http://nas:8080/api/v1/tv/s1/monitor', { episodeIds: ['e1'], monitored: false }],
    ])
  })

  it('searches and grabs for a target', async () => {
    const { client, calls } = server(null, {}, { ok: true })
    await expect(searchTvReleases(client, 's1', { season: 1, episode: 0 })).resolves.toEqual({ releases: [], failures: [] })
    await grabTvRelease(client, 's1', { season: 1, episode: 3 }, release)
    await deleteSeries(client, 's1', true)
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      ['POST', 'http://nas:8080/api/v1/tv/s1/search', { season: 1, episode: 0 }],
      ['POST', 'http://nas:8080/api/v1/tv/s1/grab', { season: 1, episode: 3, releaseId: 'r1', override: true }],
      ['DELETE', 'http://nas:8080/api/v1/tv/s1?deleteFiles=true', undefined],
    ])
  })

  it('searches TV automatically for a target across grabbed, no-match, conflict, and indexer failures', async () => {
    const failures = [{ indexer: 'Drunken', error: 'timed out' }]
    const headers = { 'X-Indexer-Failures': encodeURIComponent(JSON.stringify(failures)) }
    const job = { id: 'j2', protocol: 'torrent', releaseId: 'r2', title: 'Show.S01.1080p', status: 'queued' }
    const responses = [
      new Response(JSON.stringify({ grabbed: 1, jobs: [job], considered: 4, reason: 'The search stopped early because the search ran out of time; episodes still wanted: 1. Search again for them.' }), { status: 202, headers }),
      new Response(JSON.stringify({ grabbed: 0, jobs: [], considered: 0, reason: 'Nothing here needs a download.' }), { status: 200 }),
      new Response(JSON.stringify({ error: 'a download for these episodes is already in progress' }), { status: 409 }),
    ]
    const calls: { method: string; url: string; body: unknown }[] = []
    const fetcher = jest.fn(async (url: string, init: RequestInit) => {
      calls.push({ method: init.method ?? 'GET', url, body: init.body === undefined ? undefined : JSON.parse(init.body as string) })
      return responses.shift()!
    }) as unknown as typeof fetch
    const client = createClient({ serverURL: 'http://nas:8080', token: 't' }, fetcher)

    await expect(autoSearchTv(client, 's1', { season: 1, episode: 0 })).resolves.toEqual({
      grabbed: 1,
      jobs: [job],
      considered: 4,
      reason: 'The search stopped early because the search ran out of time; episodes still wanted: 1. Search again for them.',
      failures,
    })
    await expect(autoSearchTv(client, 's1', { season: -1, episode: 0 })).resolves.toEqual({
      grabbed: 0,
      jobs: [],
      considered: 0,
      reason: 'Nothing here needs a download.',
      failures: [],
    })
    await expect(autoSearchTv(client, 's1', { season: 1, episode: 2 })).rejects.toMatchObject({
      kind: 'invalid',
      status: 409,
      message: 'a download for these episodes is already in progress',
    })
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      ['POST', 'http://nas:8080/api/v1/tv/s1/search/auto', { season: 1, episode: 0 }],
      ['POST', 'http://nas:8080/api/v1/tv/s1/search/auto', { season: -1, episode: 0 }],
      ['POST', 'http://nas:8080/api/v1/tv/s1/search/auto', { season: 1, episode: 2 }],
    ])
  })
})

describe('subtitles', () => {
  it('reads detail, streams, and search results with null lists as empty', async () => {
    const video = { rootId: 'tv', path: 'Show/S01E01.mkv' }
    const { client, calls } = server({ video, sidecars: null, wanted: null, profileId: 'p', monitored: true }, null, { results: null, warnings: ['OpenSubtitles is rate limited'] })
    await expect(subtitleDetail(client, 'episode', 'e/1')).resolves.toEqual({ video, sidecars: [], wanted: [], profileId: 'p', monitored: true })
    await expect(videoStreams(client, 'episode', 'e/1')).resolves.toEqual([])
    await expect(searchSubtitles(client, 'movie', 'm1')).resolves.toEqual({ results: [], warnings: ['OpenSubtitles is rate limited'] })
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET http://nas:8080/api/v1/subtitles/episode/e%2F1',
      'GET http://nas:8080/api/v1/subtitles/episode/e%2F1/streams',
      'POST http://nas:8080/api/v1/subtitles/movie/m1/search',
    ])
    // An empty search asks for the languages the video's profile wants.
    expect(calls[2].body).toEqual({})
  })

  it('downloads exactly the chosen result and follows the queued job', async () => {
    const result = { providerId: 'os', providerName: 'OpenSubtitles', fileId: 'f1', language: 'en', format: 'srt', forced: false, hi: true, downloads: 9, release: 'Heat.1995', fileName: 'heat.srt', score: 90 } satisfies SubtitleResult
    const { client, calls } = server({ id: 'j/1', status: 'queued', error: '' }, { id: 'j/1', status: 'failed', error: 'OpenSubtitles quota reached' })
    const job = await downloadSubtitle(client, 'movie', 'm1', result)
    await expect(subtitleJob(client, job.id)).resolves.toMatchObject({ status: 'failed', error: 'OpenSubtitles quota reached' })
    expect(calls[0]).toEqual({ method: 'POST', url: 'http://nas:8080/api/v1/subtitles/movie/m1/download', body: { providerId: 'os', fileId: 'f1', language: 'en', forced: false, hi: true, fileName: 'heat.srt' } })
    expect(calls[1]).toMatchObject({ method: 'GET', url: 'http://nas:8080/api/v1/subtitles/jobs/j%2F1' })
  })

  it.each([
    ['queued', false],
    ['running', false],
    ['done', true],
    ['failed', true],
    ['cancelled', true],
  ])('treats a %s job as finished: %s', (status, done) => {
    expect(finished({ status })).toBe(done)
  })
})
