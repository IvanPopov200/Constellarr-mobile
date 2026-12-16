import { ApiError, createClient } from '@/api/client'
import { deviceRegion, getExplore, getTitle, getTitleRows, requestTitle, searchTitles, type ExploreCard } from '@/api/discovery'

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

  it('reads a title by TMDB or IMDb ID with the server’s card, and its related rows by TMDB ID', async () => {
    const owned = { ...card, libraryId: 'm1', libraryStatus: 'missing' }
    const { client, calls } = server({ '/explore/title': { tmdbId: 27205, card: owned, people: null, trailers: null, keywords: null }, '/explore/title/rows': null })
    const view = await getTitle(client, 'movie', { tmdb: 27205 })
    expect(view.card).toEqual(owned)
    expect(view.people).toEqual([])
    expect((await getTitle(client, 'tv', { imdb: 'tt0944947' })).trailers).toEqual([])
    expect(await getTitleRows(client, 'tv', 1399)).toEqual([])
    expect(calls.map((call) => call.url)).toEqual([
      'http://nas:8080/api/v1/explore/title?type=movie&tmdb=27205',
      'http://nas:8080/api/v1/explore/title?type=tv&imdb=tt0944947',
      'http://nas:8080/api/v1/explore/title/rows?type=tv&tmdb=1399',
    ])
  })

  it('omits the region when the device has none', async () => {
    const { client, calls } = server({ '/explore': { rows: null, region: 'US', permissions: {} } })
    await getExplore(client, deviceRegion('en-u-ca-gregory'))
    expect(calls[0].url).toBe('http://nas:8080/api/v1/explore')
  })

  it('searches all media together or restricts results without losing request state', async () => {
    const { client, calls } = server({ '/explore/search': { cards: [{ ...card, requestStatus: 'approving' }] } })
    expect(await searchTitles(client, 'all', ' inception ')).toEqual([{ ...card, requestStatus: 'approving' }])
    await searchTitles(client, 'tv', 'dark')
    expect(calls.map((call) => call.url)).toEqual(['http://nas:8080/api/v1/explore/search?q=inception', 'http://nas:8080/api/v1/explore/search?q=dark&type=tv'])
  })

  it.each([
    ['en-GB', 'GB'],
    ['de_AT', 'AT'],
    ['zh-Hans-CN', 'CN'],
    ['en', undefined],
    ['en-u-ca-gregory', undefined],
    ['en-GB-u-ca-gregory', 'GB'],
    ['sr-Latn-RS-x-ca', 'RS'],
    ['es-419', undefined],
  ])('reads the region of %p as %p', (locale, region) => {
    expect(deviceRegion(locale)).toBe(region)
  })
})

it('omits seasons for whole series and movies and sends only the selected numbers otherwise', async () => {
  const { client, calls } = server({ '/explore': { ...card, requestId: 'r' } })
  expect((await requestTitle(client, 'movie', 27205)).requestId).toBe('r')
  await requestTitle(client, 'tv', 22)
  await requestTitle(client, 'tv', 22, [1, 3])
  expect(calls.map((call) => call.body)).toEqual([
    { mediaType: 'movie', tmdbId: 27205, action: 'request' },
    { mediaType: 'tv', tmdbId: 22, action: 'request' },
    { mediaType: 'tv', tmdbId: 22, action: 'request', seasons: [1, 3] },
  ])
})

it('preserves a refusal instead of trying an add', async () => {
  const { client, calls } = server({ '/explore': 403 })
  await expect(requestTitle(client, 'movie', 1)).rejects.toEqual(new ApiError('forbidden', 'not permitted', 403))
  expect(calls).toHaveLength(1)
})
