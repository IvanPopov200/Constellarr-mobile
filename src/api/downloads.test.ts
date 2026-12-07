import { ApiError, createClient } from '@/api/client'
import { cancelDownload, getStorage, listDownloads, listTorrents, pauseAll, removeTorrent, resumeTorrent, type JobLink } from '@/api/downloads'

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
        ? { jobs: [{ id: 'a', name: 'Heat.1995' }, { id: 'b', name: 'by.hand' }] }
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

  it('posts actions as JSON to the transfer and escapes ids', async () => {
    const { calls, client } = server(() => ({}))
    await cancelDownload(client, 'a/b')
    await resumeTorrent(client, 't1')
    await pauseAll(client)
    expect(calls.map(({ url, method, body }) => [method, url, body])).toEqual([
      ['POST', 'http://nas:8080/api/v1/downloads/a%2Fb/cancel', '{}'],
      ['POST', 'http://nas:8080/api/v1/torrents/t1/resume', '{}'],
      ['POST', 'http://nas:8080/api/v1/downloads/pause', '{}'],
    ])
  })

  it('says whether removing a torrent deletes its files', async () => {
    const { calls, client } = server(() => ({ id: 't1', filesRemoved: true }))
    await removeTorrent(client, 't1', true)
    await removeTorrent(client, 't1', false)
    expect(calls.map(({ url, method }) => `${method} ${url}`)).toEqual(['DELETE http://nas:8080/api/v1/torrents/t1?files=true', 'DELETE http://nas:8080/api/v1/torrents/t1?files=false'])
  })

  it('surfaces the server sentence and status kind', async () => {
    const { client } = server(() => 403)
    await expect(getStorage(client)).rejects.toEqual(new ApiError('forbidden', 'torrent not found', 403))
  })
})
