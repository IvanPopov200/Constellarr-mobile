import { ApiError, createClient } from '@/api/client'
import { addPayload, addTitle, deviceRegion, findCard, getAddOptions, getExplore, getTitle, getTitleRows, requestTitle, searchCard, searchTitles, type AddChoice, type ExploreCard } from '@/api/discovery'

type Call = { url: string; method: string; body?: unknown }

// Answers each path with JSON or a status number and records what was asked.
function server(routes: Record<string, unknown>) {
  const calls: Call[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    const path = new URL(url).pathname.replace('/api/v1', '')
    const answer = path in routes ? routes[path] : 404
    return typeof answer === 'number' ? new Response('{"error":"not permitted"}', { status: answer }) : new Response(JSON.stringify(answer), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher) }
}

const card: ExploreCard = { mediaType: 'movie', tmdbId: 27205, imdbId: 'tt1375666', title: 'Inception', year: 2010, overview: '', poster: '/api/v1/tmdb-image/w342/p.jpg', backdrop: '', rating: 8.4 }

describe('reading Explore', () => {
  it('asks for the device region and treats missing lists as empty', async () => {
    const { client, calls } = server({ '/explore': { rows: [{ id: 'trending-week', title: 'Trending', cards: null }, { id: 'popular', title: 'Popular', cards: [card] }], region: 'GB', permissions: {} } })
    const explore = await getExplore(client, 'GB')
    expect(calls[0].url).toBe('http://nas:8080/api/v1/explore?region=GB')
    expect(explore.rows.map((row) => row.cards.length)).toEqual([0, 1])
  })

  it('reads a title by IMDb ID and its related rows by TMDB ID', async () => {
    const { client, calls } = server({ '/explore/title': { tmdbId: 27205, people: null, trailers: null, keywords: null }, '/explore/title/rows': null })
    expect((await getTitle(client, 'movie', 'tt1375666')).people).toEqual([])
    expect(await getTitleRows(client, 'tv', 1399)).toEqual([])
    expect(calls.map((call) => call.url)).toEqual(['http://nas:8080/api/v1/explore/title?type=movie&imdb=tt1375666', 'http://nas:8080/api/v1/explore/title/rows?type=tv&tmdb=1399'])
  })

  it('searches movies and TV on their own discover endpoints', async () => {
    const { client, calls } = server({ '/movies/discover': [{ imdbId: 'tt1375666', title: 'Inception' }], '/tv/discover': null })
    expect(await searchTitles(client, 'movie', ' inception ')).toHaveLength(1)
    expect(await searchTitles(client, 'tv', 'dark')).toEqual([])
    expect(calls.map((call) => call.url)).toEqual(['http://nas:8080/api/v1/movies/discover?q=inception', 'http://nas:8080/api/v1/tv/discover?q=dark'])
  })

  it.each([
    ['en-GB', 'GB'],
    ['de_AT', 'AT'],
    ['zh-Hans-CN', 'CN'],
    ['en', undefined],
  ])('reads the region of %p as %p', (locale, region) => {
    expect(deviceRegion(locale)).toBe(region)
  })
})

describe('findCard', () => {
  const requested = { ...card, requestId: 'r1', requestStatus: 'pending' as const }
  it('finds a title in Explore rows, title rows, or a picked search hit, preferring one that knows its state', () => {
    const answers = [{ rows: [{ cards: [card] }] }, [{ cards: [requested] }], { tmdbId: 27205, tagline: 'a title view' }]
    expect(findCard(answers, 'movie', 27205)).toBe(requested)
    expect(findCard([card], 'movie', 27205)).toBe(card)
  })
  it('never confuses a movie and a series with the same TMDB ID', () => {
    expect(findCard([{ rows: [{ cards: [card] }] }], 'tv', 27205)).toBeUndefined()
  })
  it('turns a search hit into a card once its TMDB ID is known', () => {
    const hit = { imdbId: 'tt1375666', title: 'Inception', year: 2010, type: 'movie', runtime: 148, rating: null, poster: 'https://img/p.jpg', plot: 'Dreams.' }
    expect(searchCard(hit, 'movie', { tmdbId: 27205, backdrop: '/b.jpg' })).toEqual({ mediaType: 'movie', tmdbId: 27205, imdbId: 'tt1375666', title: 'Inception', year: 2010, overview: 'Dreams.', poster: 'https://img/p.jpg', backdrop: '/b.jpg', rating: 0 })
  })
})

describe('adding and requesting', () => {
  const movie = (patch: Partial<Extract<AddChoice, { mediaType: 'movie' }>>): AddChoice => ({ mediaType: 'movie', monitored: true, search: false, profileId: '', rootId: '', ...patch })

  it.each([
    ['Add', movie({}), { monitored: true, autoDownload: false }],
    ['Add and search', movie({ search: true }), { monitored: true, autoDownload: true }],
    ['Add, not monitored', movie({ monitored: false }), { monitored: false, autoDownload: false }],
    ['Add and search, not monitored', movie({ monitored: false, search: true }), { monitored: true, autoDownload: true }],
  ])('%s sends the movie monitoring the server expects', (_, choice, expected) => {
    expect(addPayload({ ...card, imdbId: 'tt1375666' }, choice)).toMatchObject(expected)
  })

  it('sends the series monitor mode, and none adds it unmonitored', () => {
    const series = { ...card, mediaType: 'tv' as const, imdbId: 'tt0944947', title: 'Game of Thrones', year: 2011 }
    expect(addPayload(series, { mediaType: 'tv', monitor: 'future', search: true, profileId: 'p2', rootId: 'r2' })).toEqual({
      imdbId: 'tt0944947',
      metadata: { imdbId: 'tt0944947', title: 'Game of Thrones', year: 2011, type: 'series', poster: card.poster },
      monitored: true,
      monitorMode: 'future',
      profileId: 'p2',
      rootId: 'r2',
    })
    expect(addPayload(series, { mediaType: 'tv', monitor: 'none', search: false, profileId: '', rootId: '' })).toMatchObject({ monitored: false, monitorMode: 'none' })
  })

  it('posts a movie to /movies and a series to /tv and returns the library ID', async () => {
    const { client, calls } = server({ '/movies': { id: 'm1' }, '/tv': { id: 's1' } })
    expect(await addTitle(client, { ...card, imdbId: 'tt1375666' }, movie({ search: true }))).toBe('m1')
    expect(await addTitle(client, { ...card, mediaType: 'tv', imdbId: 'tt0944947' }, { mediaType: 'tv', monitor: 'all', search: true, profileId: '', rootId: '' })).toBe('s1')
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual(['POST /api/v1/movies', 'POST /api/v1/tv'])
  })

  it('requests through Explore by TMDB ID so the server resolves the IMDb ID', async () => {
    const { client, calls } = server({ '/explore': { ...card, requestId: 'r1', requestStatus: 'pending' } })
    expect((await requestTitle(client, 'movie', 27205)).requestId).toBe('r1')
    expect(calls[0]).toMatchObject({ method: 'POST', body: { mediaType: 'movie', tmdbId: 27205, action: 'request' } })
  })

  it('falls back to the server defaults when profiles and folders are not readable', async () => {
    const { client } = server({ '/movie-profiles': 403, '/tv-config': 403 })
    await expect(getAddOptions(client, 'tv')).resolves.toEqual({ profiles: [], roots: [] })
  })

  it('reads profiles and the root folders of the right library', async () => {
    const { client, calls } = server({ '/movie-profiles': [{ id: 'p1', name: 'HD', qualities: [] }], '/movie-config': { rootFolders: [{ id: 'r1', path: '/movies' }] } })
    await expect(getAddOptions(client, 'movie')).resolves.toEqual({ profiles: [{ id: 'p1', name: 'HD' }], roots: [{ id: 'r1', path: '/movies' }] })
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual(['/api/v1/movie-profiles', '/api/v1/movie-config'])
  })

  it('passes a refusal through with the server’s reason', async () => {
    const { client } = server({ '/explore': 403 })
    await expect(requestTitle(client, 'movie', 1)).rejects.toEqual(new ApiError('forbidden', 'not permitted', 403))
  })
})
