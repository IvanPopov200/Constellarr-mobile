import { ApiError, createClient } from '@/api/client'
import { loadPlayback, reportPlayback, type Playback } from '@/api/playback'

const session = { serverURL: 'https://jf.example/', userId: 'u1', accessToken: 'jf_secret' }
const item = { Name: 'Pilot', SeriesName: 'The Show', ParentIndexNumber: 1, IndexNumber: 2, RunTimeTicks: 36_000_000_000, UserData: { PlaybackPositionTicks: 6_000_000_000 } }
const source = { Id: 'src1', MediaStreams: [{ Type: 'Subtitle', Index: 3, IsExternal: true, Codec: 'subrip', DisplayTitle: 'English' }, { Type: 'Subtitle', Index: 2, Codec: 'ass' }] }

type Route = (url: string, init: RequestInit) => unknown

// One stub serves Constellarr and Jellyfin; each route answers JSON or a status number.
function server(routes: Record<string, Route | unknown>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((path) => url.split('?')[0].endsWith(path))
    const route = key === undefined ? 404 : routes[key]
    const answer = typeof route === 'function' ? (route as Route)(url, init) : route
    return typeof answer === 'number' ? new Response('{"error":"refused"}', { status: answer }) : new Response(JSON.stringify(answer), { status: 200 })
  }) as unknown as typeof fetch
  return { fetcher, calls, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher) }
}

const standard = (info: unknown = { MediaSources: [source], PlaySessionId: 'ps1' }) => ({
  '/api/v1/playback/session': session,
  '/api/v1/tv/s1/episodes/e1/playback': { itemId: 'it1' },
  '/api/v1/movies/m1/playback': { itemId: 'it1' },
  '/Items/it1': item,
  '/Items/it1/PlaybackInfo': info,
})

describe('loadPlayback', () => {
  it('plays the original file and reads resume, runtime, titles, and external subtitles', async () => {
    const { fetcher, client, calls } = server(standard())
    const playback = await loadPlayback(client, { kind: 'episode', seriesId: 's1', episodeId: 'e1' }, undefined, fetcher)
    expect(playback).toMatchObject({
      itemId: 'it1',
      mediaSourceId: 'src1',
      playSessionId: 'ps1',
      method: 'DirectPlay',
      source: 'https://jf.example/Videos/it1/stream?static=true&mediaSourceId=src1&PlaySessionId=ps1&api_key=jf_secret',
      externalSubtitles: [{ uri: 'https://jf.example/Videos/it1/src1/Subtitles/3/Stream.srt?api_key=jf_secret', label: 'English' }],
      title: 'Pilot',
      subtitle: 'The Show · S01E02',
      artworkURL: 'https://jf.example/Items/it1/Images/Primary?maxWidth=600',
      duration: 3600,
      resume: 600,
    })
    const info = calls.find(({ url }) => url.includes('/PlaybackInfo'))!
    expect(info.url).toBe('https://jf.example/Items/it1/PlaybackInfo?userId=u1')
    expect(info.init.body).toBe('{}')
    expect((info.init.headers as Record<string, string>).Authorization).toContain('Token="jf_secret"')
    expect((info.init.headers as Record<string, string>).Authorization).not.toContain('DeviceId')
  })

  it('asks for a converted stream with a profile and keeps the token Jellyfin put in it', async () => {
    const transcoding = { MediaSources: [{ Id: 'src1', TranscodingUrl: '/videos/it1/master.m3u8?ApiKey=jf_secret' }], PlaySessionId: 'ps2' }
    const { fetcher, client, calls } = server(standard(transcoding))
    const playback = await loadPlayback(client, { kind: 'movie', id: 'm1' }, 8_000_000, fetcher)
    expect(playback).toMatchObject({ method: 'Transcode', source: 'https://jf.example/videos/it1/master.m3u8?ApiKey=jf_secret', subtitle: undefined })
    const body = JSON.parse(calls.find(({ url }) => url.includes('/PlaybackInfo'))!.init.body as string)
    expect(body).toMatchObject({ UserId: 'u1', MaxStreamingBitrate: 8_000_000, EnableDirectPlay: false, EnableDirectStream: false, DeviceProfile: { MaxStreamingBitrate: 8_000_000 } })
  })

  it('adds the token to a converted stream that came without one', async () => {
    const { fetcher, client } = server(standard({ MediaSources: [{ Id: 'src1', TranscodingUrl: '/videos/it1/master.m3u8?a=1' }], PlaySessionId: 'ps2' }))
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, 8_000_000, fetcher)).resolves.toMatchObject({ source: 'https://jf.example/videos/it1/master.m3u8?a=1&api_key=jf_secret' })
  })

  it('says Jellyfin lacks the title when Constellarr cannot find it there', async () => {
    const { fetcher, client } = server({ ...standard(), '/api/v1/movies/m1/playback': 404 })
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, undefined, fetcher)).rejects.toMatchObject({ kind: 'notFound', message: 'Jellyfin does not have this title yet.' })
  })

  it('passes on the reason Constellarr gives for having no Jellyfin sign-in', async () => {
    const { fetcher, client } = server({ '/api/v1/playback/session': 409 })
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, undefined, fetcher)).rejects.toMatchObject({ message: 'refused', status: 409 })
  })

  it.each([
    [{ MediaSources: [], PlaySessionId: 'ps1' }, 'Jellyfin has no playable file for this title.'],
    [{ ErrorCode: 'NotAllowed' }, 'Jellyfin has no playable file for this title.'],
  ])('refuses an answer with nothing to play', async (info, message) => {
    const { fetcher, client } = server(standard(info))
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, undefined, fetcher)).rejects.toMatchObject({ message })
  })

  it('never puts the Jellyfin token in an error', async () => {
    const failing = jest.fn(async (url: string) => {
      if (url.includes('/api/v1/')) return new Response(JSON.stringify(url.includes('session') ? session : { itemId: 'it1' }))
      throw new TypeError(`Network request failed for ${url}`)
    }) as unknown as typeof fetch
    const failure = await loadPlayback(createClient({ serverURL: 'http://nas', token: 'ctlr' }, failing), { kind: 'movie', id: 'm1' }, undefined, failing).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    expect((failure as Error).message).not.toContain('jf_secret')
  })

  it.each([
    [401, 'unauthorized'],
    [500, 'server'],
  ])('turns Jellyfin %i into a %s error', async (status, kind) => {
    const { fetcher, client } = server({ ...standard(), '/Items/it1': status })
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, undefined, fetcher)).rejects.toMatchObject({ kind, status })
  })
})

describe('reportPlayback', () => {
  const playback = { session, itemId: 'it1', mediaSourceId: 'src1', playSessionId: 'ps1', method: 'DirectPlay' } as Playback

  it.each([
    ['start', '/Sessions/Playing'],
    ['progress', '/Sessions/Playing/Progress'],
    ['stopped', '/Sessions/Playing/Stopped'],
  ] as const)('reports %s in ticks on the play session', async (event, path) => {
    const { fetcher, calls } = server({ [path]: {} })
    await reportPlayback(playback, event, { position: 61.5, paused: true }, fetcher)
    expect(calls[0].url).toBe(`https://jf.example${path}`)
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ ItemId: 'it1', MediaSourceId: 'src1', PlaySessionId: 'ps1', PositionTicks: 615_000_000, IsPaused: true, CanSeek: true, PlayMethod: 'DirectPlay' })
  })
})
