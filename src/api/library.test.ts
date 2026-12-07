import { createClient } from '@/api/client'
import { deleteMovie, getMovie, grabMovieRelease, listMovies, movieHistory, refreshMovie, searchMovieReleases, setMovieMonitored, type Movie, type Release } from '@/api/movies'
import { downloadSubtitle, searchSubtitles, subtitleDetail, videoStreams, type SubtitleResult } from '@/api/subtitles'
import { deleteSeries, getSeries, grabTvRelease, listSeries, monitorEpisodes, searchTvReleases, setSeriesMonitored, type Series } from '@/api/tv'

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
    await expect(searchMovieReleases(client, 'm 1')).resolves.toEqual([])
    await expect(movieHistory(client, 'm 1')).resolves.toEqual([])
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET http://nas:8080/api/v1/movies',
      'POST http://nas:8080/api/v1/movies/m%201/search',
      'GET http://nas:8080/api/v1/movies/m%201/history',
    ])
    expect(calls[1].body).toEqual({})
  })

  it('sends the whole movie back to change monitoring', async () => {
    const { client, calls } = server({ ...movie, monitored: false })
    await setMovieMonitored(client, movie, false)
    expect(calls[0]).toEqual({ method: 'PUT', url: 'http://nas:8080/api/v1/movies/m%201', body: { ...movie, monitored: false } })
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

  it('passes the server’s reason on failure', async () => {
    const { client } = server(404, 409)
    await expect(getMovie(client, 'gone')).rejects.toMatchObject({ kind: 'notFound', message: 'Nope' })
    await expect(refreshMovie(client, 'm1')).rejects.toMatchObject({ kind: 'invalid', status: 409 })
  })
})

describe('tv', () => {
  const series = { id: 's1', monitored: true, episodes: [{ id: 'e1' }] } as unknown as Series

  it('lists series and gives a detail its episodes even when the server sends none', async () => {
    const { client } = server(null, { id: 's1', episodes: null })
    await expect(listSeries(client)).resolves.toEqual([])
    await expect(getSeries(client, 's1')).resolves.toEqual({ id: 's1', episodes: [] })
  })

  it('changes series monitoring without sending episodes', async () => {
    const { client, calls } = server({})
    await setSeriesMonitored(client, series, false)
    expect(calls[0]).toMatchObject({ method: 'PUT', url: 'http://nas:8080/api/v1/tv/s1', body: { id: 's1', monitored: false } })
    expect(calls[0].body).not.toHaveProperty('episodes')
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
    await expect(searchTvReleases(client, 's1', { season: 1, episode: 0 })).resolves.toEqual([])
    await grabTvRelease(client, 's1', { season: 1, episode: 3 }, release)
    await deleteSeries(client, 's1', true)
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      ['POST', 'http://nas:8080/api/v1/tv/s1/search', { season: 1, episode: 0 }],
      ['POST', 'http://nas:8080/api/v1/tv/s1/grab', { season: 1, episode: 3, releaseId: 'r1', override: true }],
      ['DELETE', 'http://nas:8080/api/v1/tv/s1?deleteFiles=true', undefined],
    ])
  })
})

describe('subtitles', () => {
  it('reads detail, streams, and search results with null lists as empty', async () => {
    const { client, calls } = server({ sidecars: null, wanted: null, profileId: 'p', monitored: true }, null, { results: null, warnings: ['OpenSubtitles is rate limited'] })
    await expect(subtitleDetail(client, 'episode', 'e/1')).resolves.toEqual({ sidecars: [], wanted: [], profileId: 'p', monitored: true })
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

  it('downloads exactly the chosen result', async () => {
    const result = { providerId: 'os', providerName: 'OpenSubtitles', fileId: 'f1', language: 'en', format: 'srt', forced: false, hi: true, downloads: 9, release: 'Heat.1995', fileName: 'heat.srt', score: 90 } satisfies SubtitleResult
    const { client, calls } = server({})
    await downloadSubtitle(client, 'movie', 'm1', result)
    expect(calls[0]).toEqual({ method: 'POST', url: 'http://nas:8080/api/v1/subtitles/movie/m1/download', body: { providerId: 'os', fileId: 'f1', language: 'en', forced: false, hi: true, fileName: 'heat.srt' } })
  })
})
