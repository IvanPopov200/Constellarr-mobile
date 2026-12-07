import { createClient } from '@/api/client'
import { album, artists, coverPath, grabRelease, monitorAlbum, monitorArtist, refreshAlbum, searchAlbum } from '@/api/music'

function server(body: unknown, status = 200) {
  const fetcher = jest.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status })) as jest.Mock
  return { fetcher, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher as unknown as typeof fetch) }
}

const sent = (fetcher: jest.Mock) => {
  const [url, init] = fetcher.mock.calls[0] as [string, RequestInit]
  return { url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) }
}

describe('music client', () => {
  it('turns Go nil lists into empty arrays at every level', async () => {
    const { client } = server([{ id: 'a1', name: 'Björk', albums: [{ id: 'b1', tracks: null, files: null }] }, { id: 'a2', name: 'Nobody' }])
    const list = await artists(client)
    expect(list[0].albums?.[0]).toMatchObject({ tracks: [], files: [] })
    expect(list[1].albums).toEqual([])
    await expect(artists(server(null).client)).resolves.toEqual([])
  })

  it('reads one album by its escaped id', async () => {
    const { client, fetcher } = server({ id: 'a/1', tracks: null, files: [] })
    await expect(album(client, 'a/1')).resolves.toMatchObject({ tracks: [] })
    expect(sent(fetcher)).toMatchObject({ url: 'http://nas:8080/api/v1/music/albums/a%2F1', method: 'GET' })
  })

  it.each([
    ['all', true],
    ['future', true],
    ['missing', true],
    ['none', false],
  ] as const)('monitors an artist with option %s', async (option, monitored) => {
    const { client, fetcher } = server({})
    await monitorArtist(client, 'a1', option)
    expect(sent(fetcher)).toEqual({ url: 'http://nas:8080/api/v1/music/artists/a1/monitor', method: 'POST', body: { monitored, monitorOption: option } })
  })

  it('keeps the album quality profile when changing monitoring', async () => {
    const { client, fetcher } = server({})
    await monitorAlbum(client, { id: 'b1', profileId: 'lossless' }, false)
    expect(sent(fetcher)).toEqual({ url: 'http://nas:8080/api/v1/music/albums/b1/monitor', method: 'POST', body: { monitored: false, profileId: 'lossless' } })
  })

  it('posts an empty JSON body to refresh, which the server requires', async () => {
    const { client, fetcher } = server({})
    await refreshAlbum(client, 'b1')
    expect(sent(fetcher)).toEqual({ url: 'http://nas:8080/api/v1/music/albums/b1/refresh', method: 'POST', body: {} })
  })

  it('searches an album and grabs a release, with override only when asked', async () => {
    const search = server(null)
    await expect(searchAlbum(search.client, 'b1')).resolves.toEqual([])
    expect(sent(search.fetcher)).toMatchObject({ url: 'http://nas:8080/api/v1/music/albums/b1/search', method: 'POST' })
    const grab = server({ id: 'job1' })
    await grabRelease(grab.client, 'b1', 'nzb-7')
    expect(sent(grab.fetcher).body).toEqual({ releaseId: 'nzb-7', override: false })
  })

  it('only asks for a cover the server can have', () => {
    expect(coverPath({ id: 'b1', musicBrainzId: 'mb', coverPath: '' })).toBe('/api/v1/music/albums/b1/cover')
    expect(coverPath({ id: 'b2', musicBrainzId: '', coverPath: '/music/x/cover.jpg' })).toBe('/api/v1/music/albums/b2/cover')
    expect(coverPath({ id: 'b3', musicBrainzId: '', coverPath: '' })).toBeNull()
  })
})
