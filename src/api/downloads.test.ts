import { ApiError, createClient } from '@/api/client'
import { getStorage, getTorrent, listDownloads, listTorrents, type JobLink } from '@/api/downloads'

type Answer = unknown | number

function server(answer: (url: string, init: RequestInit) => Answer) {
  const calls: { url: string; method: string; body: unknown }[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body })
    const result = answer(url, init)
    return typeof result === 'number' ? new Response('{"error":"torrent not found"}', { status: result }) : new Response(JSON.stringify(result), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, client: createClient({ serverURL: 'http://nas:8080/', token: 't' }, fetcher) }
}

const link: JobLink = { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'pending' }

describe('downloads API', () => {
  it('lists Usenet jobs with recent history', async () => {
    const { calls, client } = server(() => [])
    await listDownloads(client)
    expect(calls[0].url).toBe('http://nas:8080/api/v1/downloads?protocol=usenet&limit=25')
  })

  it('joins the library link onto torrents the library grabbed', async () => {
    const { calls, client } = server((url) =>
      url.includes('/torrents')
        ? { jobs: [{ id: 'a', name: 'Heat.1995', releaseId: 'old-grab' }, { id: 'b', name: 'by.hand' }] }
        : [
            { id: 'a', link },
            { id: 'x', link: { ...link, libraryId: 'other' } },
          ],
    )
    const torrents = await listTorrents(client)
    expect(torrents.map((torrent) => [torrent.id, torrent.link?.libraryId])).toEqual([
      ['a', 'm1'],
      ['b', undefined],
    ])
    expect(calls.map((call) => call.url)).toEqual(['http://nas:8080/api/v1/torrents', 'http://nas:8080/api/v1/downloads?protocol=torrent&limit=100'])
  })

  it('uses the native torrent links without a duplicate queue request, escapes detail IDs, and normalizes missing peers', async () => {
    const { calls, client } = server((url) => (url.includes('/torrents/') ? { job: { id: 'a/b' }, peers: null } : { jobs: [{ id: 'a/b', link }] }))
    expect((await listTorrents(client))[0].link).toEqual(link)
    expect((await getTorrent(client, 'a/b')).peers).toEqual([])
    expect(calls.map(({ method, url }) => [method, url])).toEqual([
      ['GET', 'http://nas:8080/api/v1/torrents'],
      ['GET', 'http://nas:8080/api/v1/torrents/a%2Fb'],
    ])
  })

  it('surfaces the server sentence and status kind', async () => {
    const { client } = server(() => 403)
    await expect(getStorage(client)).rejects.toEqual(new ApiError('forbidden', 'torrent not found', 403))
  })
})
