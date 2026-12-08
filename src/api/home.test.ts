import { ApiError, createClient } from '@/api/client'
import { getJellyfinRows } from '@/api/home'

function server(status: number, answer: unknown) {
  const urls: string[] = []
  const fetcher = jest.fn(async (url: string) => {
    urls.push(url)
    return new Response(answer === undefined ? '' : JSON.stringify(answer), { status })
  }) as unknown as typeof fetch
  return { urls, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher) }
}

const item = {
  id: 'j1',
  mediaType: 'movie',
  title: 'Heat',
  image: '/api/v1/movie-poster?imdbId=tt0113277',
  url: 'https://jellyfin.example/web/#/details?id=j1',
  progress: 42.5,
  minutesLeft: 95,
  libraryId: 'm1',
}

it('reads both Jellyfin rows and treats null rows as empty', async () => {
  const { client, urls } = server(200, { continueWatching: [item], nextUp: null })
  expect(await getJellyfinRows(client)).toEqual({ continueWatching: [item], nextUp: [] })
  expect(urls).toEqual(['http://nas:8080/api/v1/home/jellyfin'])
})

it('answers no rows when the server has no Jellyfin rows endpoint yet', async () => {
  const { client } = server(404, { error: 'not found' })
  expect(await getJellyfinRows(client)).toEqual({ continueWatching: [], nextUp: [] })
})

it('answers no rows for an empty body', async () => {
  const { client } = server(200, undefined)
  expect(await getJellyfinRows(client)).toEqual({ continueWatching: [], nextUp: [] })
})

it('passes other failures on', async () => {
  const { client } = server(500, { error: 'jellyfin is down' })
  await expect(getJellyfinRows(client)).rejects.toEqual(new ApiError('server', 'jellyfin is down', 500))
})
