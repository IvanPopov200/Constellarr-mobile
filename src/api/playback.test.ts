import { ApiError, createClient } from '@/api/client'
import { connectPlayback, needs } from '@/api/jellyfin'
import { enqueueReport, loadPlayback, reportDeadline, reportPlayback, type Playback } from '@/api/playback'

const session = { serverURL: 'https://jf.example/', userId: 'u1', accessToken: 'jf_secret' }
const item = { Name: 'Pilot', SeriesName: 'The Show', ParentIndexNumber: 1, IndexNumber: 2, RunTimeTicks: 36_000_000_000, UserData: { PlaybackPositionTicks: 6_000_000_000 } }
const source = { Id: 'src1', MediaStreams: [{ Type: 'Subtitle', Index: 3, IsExternal: true, Codec: 'subrip', DisplayTitle: 'English' }, { Type: 'Subtitle', Index: 2, Codec: 'ass' }] }

const allow = async () => true

type Route = (url: string, init: RequestInit) => unknown

// One stub serves Constellarr and Jellyfin; each route answers JSON, a status number, or a whole Response.
function server(routes: Record<string, Route | unknown>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((path) => url.split('?')[0].endsWith(path))
    const route = key === undefined ? 404 : routes[key]
    const answer = typeof route === 'function' ? (route as Route)(url, init) : route
    if (answer instanceof Response) return answer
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
    const playback = await loadPlayback(client, { kind: 'episode', seriesId: 's1', episodeId: 'e1' }, allow, undefined, undefined, fetcher)
    expect(playback).toMatchObject({
      itemId: 'it1',
      mediaSourceId: 'src1',
      playSessionId: 'ps1',
      method: 'DirectPlay',
      source: 'https://jf.example/Videos/it1/stream?static=true&mediaSourceId=src1&PlaySessionId=ps1&ApiKey=jf_secret',
      externalSubtitles: [{ uri: 'https://jf.example/Videos/it1/src1/Subtitles/3/Stream.srt?ApiKey=jf_secret', label: 'English' }],
      title: 'Pilot',
      subtitle: 'The Show · S01E02',
      artworkURL: 'https://jf.example/Items/it1/Images/Primary?maxWidth=600',
      duration: 3600,
      resume: 600,
    })
    const info = calls.find(({ url }) => url.includes('/PlaybackInfo'))!
    expect(info.url).toBe('https://jf.example/Items/it1/PlaybackInfo?userId=u1')
    expect(JSON.parse(info.init.body as string)).toMatchObject({ UserId: 'u1', EnableDirectPlay: true, EnableDirectStream: true, EnableTranscoding: false, MediaSourceId: 'it1', SubtitleStreamIndex: -1, DeviceProfile: { TranscodingProfiles: [] } })
    expect((info.init.headers as Record<string, string>).Authorization).toContain('Token="jf_secret"')
    expect((info.init.headers as Record<string, string>).Authorization).not.toContain('DeviceId')
  })

  it('asks for a converted stream with a profile and keeps the token Jellyfin put in it', async () => {
    const transcoding = { MediaSources: [{ Id: 'src1', TranscodingUrl: '/videos/it1/master.m3u8?ApiKey=jf_secret' }], PlaySessionId: 'ps2' }
    const { fetcher, client, calls } = server(standard(transcoding))
    const playback = await loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, 8_000_000, undefined, fetcher)
    expect(playback).toMatchObject({ method: 'Transcode', source: 'https://jf.example/videos/it1/master.m3u8?ApiKey=jf_secret', subtitle: undefined })
    const body = JSON.parse(calls.find(({ url }) => url.includes('/PlaybackInfo'))!.init.body as string)
    expect(body).toMatchObject({ UserId: 'u1', MaxStreamingBitrate: 8_000_000, EnableDirectPlay: false, EnableDirectStream: false, DeviceProfile: { MaxStreamingBitrate: 8_000_000 } })
  })

  it.each([
    ['/videos/it1/master.m3u8?a=1', 'https://jf.example/videos/it1/master.m3u8?a=1&ApiKey=jf_secret'],
    ['/videos/it1/master.m3u8', 'https://jf.example/videos/it1/master.m3u8?ApiKey=jf_secret'],
    ['/videos/it1/master.m3u8?api_key=jf_secret&a=1', 'https://jf.example/videos/it1/master.m3u8?ApiKey=jf_secret&a=1'],
  ])('gives the converted stream %s the token as ApiKey, which Jellyfin 12 requires', async (TranscodingUrl, expected) => {
    const { fetcher, client } = server(standard({ MediaSources: [{ Id: 'src1', TranscodingUrl }], PlaySessionId: 'ps2' }))
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, 8_000_000, undefined, fetcher)).resolves.toMatchObject({ source: expected })
  })

  it('plays the original file even when Jellyfin offers a converted stream for it', async () => {
    const { fetcher, client } = server(standard({ MediaSources: [{ ...source, TranscodingUrl: '/videos/it1/master.m3u8?ApiKey=jf_secret' }], PlaySessionId: 'ps1' }))
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher)).resolves.toMatchObject({
      method: 'DirectPlay',
      source: 'https://jf.example/Videos/it1/stream?static=true&mediaSourceId=src1&PlaySessionId=ps1&ApiKey=jf_secret',
    })
  })

  it.each(['Dvd', 'BluRay'])('keeps a %s source out of Original, which Jellyfin would convert, and offers conversion', async (VideoType) => {
    const { fetcher, client } = server(standard({ MediaSources: [{ ...source, VideoType }], PlaySessionId: 'ps1' }))
    const failure = await loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher).catch((error: unknown) => error)
    expect(needs(failure, 'conversionRequired')).toBe(true)
    const converted = { MediaSources: [{ Id: 'src1', VideoType, TranscodingUrl: '/videos/it1/master.m3u8' }], PlaySessionId: 'ps2' }
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, 8_000_000, undefined, server(standard(converted)).fetcher)).resolves.toMatchObject({ method: 'Transcode' })
  })

  it('asks for the Jellyfin password, in its own words, when Constellarr says Quick Connect is off', async () => {
    const refused = new Response(JSON.stringify({ error: 'Jellyfin Quick Connect is off at https://jf.example', passwordRequired: true }), { status: 409 })
    const { fetcher, client } = server({ ...standard(), '/api/v1/playback/session': () => refused })
    const failure = await loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher).catch((error: unknown) => error)
    expect(needs(failure, 'passwordRequired')).toBe(true)
    expect(failure).toMatchObject({ status: 409, message: expect.stringContaining('needs your Jellyfin password once') })
    expect((failure as Error).message).not.toContain('jf.example')
  })

  it('explains when Constellarr refuses to talk to Jellyfin over public plain HTTP', async () => {
    const cleartext = new Response(JSON.stringify({ code: 'jellyfin_cleartext', error: 'Jellyfin URL uses unencrypted HTTP at http://jf.example' }), { status: 409 })
    for (const path of ['/api/v1/playback/session', '/api/v1/movies/m1/playback']) {
      const { fetcher, client } = server({ ...standard(), [path]: () => cleartext.clone() })
      const failure = await loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher).catch((error: unknown) => error)
      expect(failure).toMatchObject({ status: 409, message: 'Your server reaches Jellyfin without encryption; ask the owner to use HTTPS.' })
    }
  })

  it('says Jellyfin lacks the title when Constellarr cannot find it there', async () => {
    const { fetcher, client } = server({ ...standard(), '/api/v1/movies/m1/playback': 404 })
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher)).rejects.toMatchObject({ kind: 'notFound', message: 'Jellyfin does not have this title yet.' })
  })

  it.each([
    ['/api/v1/playback/session', 409, 'Your account is not linked to a Jellyfin user, or Jellyfin is not connected. Ask an administrator to check the Jellyfin connection in Constellarr.'],
    ['/api/v1/playback/session', 404, 'This Constellarr server cannot hand playback to a phone yet. Update Constellarr.'],
    ['/api/v1/playback/session', 502, 'Constellarr could not reach Jellyfin. Try again later.'],
    ['/api/v1/movies/m1/playback', 403, 'Your account is not allowed to play from the library.'],
    ['/api/v1/movies/m1/playback', 500, 'Constellarr answered 500 while getting the stream ready.'],
  ])('shows its own sentence, never Constellarr\'s, when %s answers %i', async (path, status, message) => {
    const leaky = new Response(JSON.stringify({ error: 'could not open https://jf.example/Videos/1/stream?ApiKey=jf_secret' }), { status })
    const { fetcher, client } = server({ ...standard(), [path]: () => leaky })
    const failure = await loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher).catch((error: unknown) => error)
    expect(failure).toMatchObject({ message, status })
    expect(needs(failure, 'passwordRequired')).toBe(false)
  })

  it.each([
    [{ MediaSources: [], PlaySessionId: 'ps1' }, 'Jellyfin has no playable file for this title.'],
    [{ ErrorCode: 'NotAllowed' }, 'Jellyfin has no playable file for this title.'],
  ])('refuses an answer with nothing to play', async (info, message) => {
    const { fetcher, client } = server(standard(info))
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher)).rejects.toMatchObject({ message })
  })

  it('never puts the Jellyfin token in an error', async () => {
    const failing = jest.fn(async (url: string) => {
      if (url.includes('/api/v1/')) return new Response(JSON.stringify(url.includes('session') ? session : { itemId: 'it1' }))
      throw new TypeError(`Network request failed for ${url}`)
    }) as unknown as typeof fetch
    const failure = await loadPlayback(createClient({ serverURL: 'http://nas', token: 'ctlr' }, failing), { kind: 'movie', id: 'm1' }, allow, undefined, undefined, failing).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    expect((failure as Error).message).not.toContain('jf_secret')
  })

  it.each([
    ['a redirect', new Response(null, { status: 302, headers: { Location: 'https://sso.example/login' } })],
    ['an opaque redirect', Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' })],
  ])('never follows %s with the Jellyfin sign-in', async (_, answer) => {
    const { fetcher, client, calls } = server({ ...standard(), '/Items/it1': () => answer })
    const failure = await loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher).catch((error: unknown) => error)
    expect(failure).toMatchObject({ kind: 'redirected', message: expect.stringContaining('Jellyfin redirected') })
    expect((failure as Error).message).not.toContain('sso.example')
    expect(calls.filter(({ url }) => url.startsWith('https://jf.example')).every(({ init }) => init.redirect === 'manual')).toBe(true)
  })

  it('never follows a redirect when reporting progress', async () => {
    const { fetcher, calls } = server({ '/Sessions/Playing/Progress': 307 })
    await expect(reportPlayback({ session, itemId: 'it1', mediaSourceId: 'src1', playSessionId: 'ps1', method: 'DirectPlay' } as Playback, 'progress', { position: 1, paused: false }, undefined, fetcher)).rejects.toMatchObject({ kind: 'redirected' })
    expect(calls[0].init.redirect).toBe('manual')
  })

  it('asks before the Jellyfin token crosses the internet in the clear, and sends nothing when declined', async () => {
    const { fetcher, client, calls } = server({ ...standard(), '/api/v1/playback/session': { ...session, serverURL: 'http://jf.example' } })
    const mayReach = jest.fn(async () => false)
    const failure = await loadPlayback(client, { kind: 'movie', id: 'm1' }, mayReach, undefined, undefined, fetcher).catch((error: unknown) => error)
    expect(mayReach).toHaveBeenCalledWith('http://jf.example')
    expect(failure).toMatchObject({ kind: 'invalid', message: expect.stringContaining('https://') })
    expect(calls.some(({ url }) => url.startsWith('http://jf.example'))).toBe(false)
  })

  it('neither asks nor reaches Jellyfin once the player has closed, whether it closed while Constellarr answered or while asking', async () => {
    const insecure = { ...standard(), '/api/v1/playback/session': { ...session, serverURL: 'http://jf.example' } }
    const whileLoading = new AbortController()
    const loading = server({ ...insecure, '/api/v1/movies/m1/playback': () => (whileLoading.abort(), { itemId: 'it1' }) })
    const ask = jest.fn(async () => true)
    await expect(loadPlayback(loading.client, { kind: 'movie', id: 'm1' }, ask, undefined, whileLoading.signal, loading.fetcher)).rejects.toThrow()
    expect(ask).not.toHaveBeenCalled()
    expect(loading.calls[0].init.signal).toBe(whileLoading.signal)

    const whileAsking = new AbortController()
    const asking = server(insecure)
    const answer = jest.fn(async () => (whileAsking.abort(), true))
    await expect(loadPlayback(asking.client, { kind: 'movie', id: 'm1' }, answer, undefined, whileAsking.signal, asking.fetcher)).rejects.toThrow()
    expect(answer).toHaveBeenCalled()
    for (const { url } of [...loading.calls, ...asking.calls]) expect(url.startsWith('http://jf.example')).toBe(false)
  })

  it.each([
    [401, 'unauthorized'],
    [500, 'server'],
  ])('turns Jellyfin %i into a %s error', async (status, kind) => {
    const { fetcher, client } = server({ ...standard(), '/Items/it1': status })
    await expect(loadPlayback(client, { kind: 'movie', id: 'm1' }, allow, undefined, undefined, fetcher)).rejects.toMatchObject({ kind, status })
  })
})

describe('connectPlayback', () => {
  it('sends the password once to Constellarr and keeps nothing it answers', async () => {
    const { client, calls } = server({ '/api/v1/playback/session': (_: string, init: RequestInit) => (init.method === 'POST' ? session : 409) })
    await expect(connectPlayback(client, 'hunter2')).resolves.toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: 'http://nas:8080/api/v1/playback/session', init: { method: 'POST', body: '{"password":"hunter2"}' } })
  })

  it.each([
    [400, 'Jellyfin did not accept that password.'],
    [429, 'Too many wrong passwords. Wait a few minutes, then try again.'],
    [409, 'Your account is not linked to a Jellyfin user, or Jellyfin is not connected. Ask an administrator to check the Jellyfin connection in Constellarr.'],
    [502, 'Constellarr could not reach Jellyfin. Try again later.'],
  ])('answers %i in its own words and never repeats the password', async (status, message) => {
    const echo = new Response(JSON.stringify({ error: 'the Jellyfin password hunter2 is incorrect' }), { status })
    const { client } = server({ '/api/v1/playback/session': () => echo })
    const failure = await connectPlayback(client, 'hunter2').catch((error: unknown) => error)
    expect(failure).toMatchObject({ message, status })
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
    const { signal } = new AbortController()
    await reportPlayback(playback, event, { position: 61.5, paused: true }, signal, fetcher)
    expect(calls[0].url).toBe(`https://jf.example${path}`)
    expect(calls[0].init.signal).toBe(signal)
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      ItemId: 'it1',
      MediaSourceId: 'src1',
      PlaySessionId: 'ps1',
      PositionTicks: 615_000_000,
      IsPaused: true,
      CanSeek: true,
      PlayMethod: 'DirectPlay',
      ...(event === 'stopped' && { Failed: false }),
    })
  })

  it('ends a failed session as failed, so Jellyfin neither moves the resume point nor marks the title watched', async () => {
    const { fetcher, calls } = server({ '/Sessions/Playing/Stopped': {} })
    await reportPlayback(playback, 'stopped', { position: 5000, paused: false, failed: true }, undefined, fetcher)
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ PositionTicks: 50_000_000_000, Failed: true })
  })
})

describe('enqueueReport', () => {
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('abandons a hung report at its deadline, so the stop and the next start still go, in order', async () => {
    const order: string[] = []
    const signals: AbortSignal[] = []
    // A request that ignores the abort entirely still cannot hold the queue.
    enqueueReport((signal) => {
      order.push('progress')
      signals.push(signal)
      return new Promise(() => {})
    })
    enqueueReport(async () => void order.push('stopped'))
    const last = enqueueReport(async () => void order.push('start'))
    await jest.advanceTimersByTimeAsync(reportDeadline - 1)
    expect(order).toEqual(['progress'])
    expect(signals[0].aborted).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    await last
    expect(signals[0].aborted).toBe(true)
    expect(order).toEqual(['progress', 'stopped', 'start'])
  })

  it('sends one report at a time, in order, and keeps going after a failure', async () => {
    jest.useRealTimers()
    const order: string[] = []
    const release: (() => void)[] = []
    const report = (name: string, fail = false) => () =>
      new Promise<void>((resolve, reject) => {
        order.push(name)
        release.push(() => (fail ? reject(new Error(name)) : resolve()))
      })
    enqueueReport(report('progress', true))
    enqueueReport(report('stopped'))
    const last = enqueueReport(report('start'))
    await Promise.resolve()
    expect(order).toEqual(['progress'])
    release[0]()
    await settle()
    expect(order).toEqual(['progress', 'stopped'])
    release[1]()
    await settle()
    release[2]()
    await last
    expect(order).toEqual(['progress', 'stopped', 'start'])
  })
})
