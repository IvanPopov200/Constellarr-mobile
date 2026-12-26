import { artworkURL, audioFormat, audioItems, audioSource, favouriteItems, playsOriginal, recentlyPlayed, saveFavourite } from '@/api/jellyfin'

const session = { serverURL: 'https://jf.example/', userId: 'u1', accessToken: 'jf_secret' }

describe('audioSource', () => {
  it('streams the original file when the platform plays its format', () => {
    expect(audioSource(session, { itemId: 'it1', format: 'FLAC', lossless: true }, 'e1', 'ios')).toBe(
      'https://jf.example/Audio/it1/stream?static=true&mediaSourceId=it1&ApiKey=jf_secret',
    )
  })

  it.each([
    ['alac', 'ios', true],
    ['alac', 'android', false],
    ['aiff', 'ios', true],
    ['opus', 'android', true],
    ['opus', 'ios', false],
    ['vorbis', 'ios', false],
    ['wavpack', 'ios', false],
    ['wma', 'android', false],
    ['mp3', 'web', false],
  ] as const)('reads %s on %s as original: %s', (format, os, original) => {
    expect(playsOriginal(format, os)).toBe(original)
  })

  it('converts a lossless file to FLAC in fMP4 HLS and a lossy one to AAC in MPEG-TS HLS', () => {
    const lossless = new URL(audioSource(session, { itemId: 'it1', format: 'wavpack', lossless: true }, 'e1', 'ios'))
    expect(lossless.pathname).toBe('/Audio/it1/main.m3u8')
    expect(Object.fromEntries(lossless.searchParams)).toEqual({ audioCodec: 'flac', segmentContainer: 'mp4', playSessionId: 'e1', mediaSourceId: 'it1', ApiKey: 'jf_secret' })
    const lossy = new URL(audioSource(session, { itemId: 'it1', format: 'vorbis', lossless: false }, 'e2', 'ios'))
    expect(lossy.pathname).toBe('/Audio/it1/main.m3u8')
    expect(Object.fromEntries(lossy.searchParams)).toMatchObject({ audioCodec: 'aac', audioBitRate: '256000', segmentContainer: 'ts', playSessionId: 'e2' })
  })

  it('gives the lock screen artwork that carries no token', () => {
    expect(artworkURL(session, 'it 1')).toBe('https://jf.example/Items/it%201/Images/Primary?maxWidth=600')
  })
})

describe('audioItems', () => {
  it('asks for many items in one request, as the person sees them, and reads none when Jellyfin lists none', async () => {
    const fetcher = jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ Items: [{ Id: 'it1', AlbumId: 'al1', NormalizationGain: -6.5, UserData: { IsFavorite: true } }] })))
    await expect(audioItems(session, ['it1', 'it2'], undefined, fetcher as unknown as typeof fetch)).resolves.toEqual([{ Id: 'it1', AlbumId: 'al1', NormalizationGain: -6.5, UserData: { IsFavorite: true } }])
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.pathname).toBe('/Items')
    expect(Object.fromEntries(url.searchParams)).toEqual({ userId: 'u1', ids: 'it1,it2', enableUserData: 'true' })
    fetcher.mockResolvedValueOnce(new Response('{}'))
    await expect(audioItems(session, ['it3'], undefined, fetcher as unknown as typeof fetch)).resolves.toEqual([])
  })
})

describe('audioFormat', () => {
  // What Jellyfin 10.11 probed for each file of the rig's Every Format album, and the name Constellarr gave the same file.
  it.each([
    ['flac', 'flac', 'flac', true],
    ['m4a', 'alac', 'alac', true],
    ['m4a', 'aac', 'aac', false],
    ['mp3', 'mp3', 'mp3', false],
    ['wav', 'pcm_s16le', 'wav', true],
    ['aiff', 'pcm_s16be', 'aiff', true],
    ['ogg', 'opus', 'opus', false],
    ['ogg', 'vorbis', 'vorbis', false],
    ['wv', 'wavpack', 'wavpack', true],
    ['asf', 'wmav2', 'wma', false],
  ])('names %s with %s as %s, lossless %s', (Container, Codec, format, lossless) => {
    expect(audioFormat({ Container, MediaStreams: [{ Type: 'Video', Codec: 'mjpeg' }, { Type: 'Audio', Codec }] })).toEqual({ format, lossless })
  })

  it('falls back to the container, and to nothing, without an audio stream', () => {
    expect(audioFormat({ Container: 'mp3' })).toEqual({ format: 'mp3', lossless: false })
    expect(audioFormat(undefined)).toEqual({ format: '', lossless: false })
  })
})

describe('favourites', () => {
  const answer = (body: unknown) => jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body)))

  it('lists favourite songs and albums by name with their files', async () => {
    const fetcher = answer({ Items: [{ Id: 's1', Type: 'Audio' }] })
    await expect(favouriteItems(session, undefined, fetcher as unknown as typeof fetch)).resolves.toEqual([{ Id: 's1', Type: 'Audio' }])
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.pathname).toBe('/Items')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ userId: 'u1', filters: 'IsFavorite', includeItemTypes: 'Audio,MusicAlbum', sortBy: 'SortName', fields: 'MediaSources', recursive: 'true' })
  })

  it('lists the songs played last, latest first, with when that was', async () => {
    const items = [{ Id: 's1', AlbumId: 'al1', UserData: { LastPlayedDate: '2026-12-25T10:00:00Z' } }]
    const fetcher = answer({ Items: items })
    await expect(recentlyPlayed(session, undefined, fetcher as unknown as typeof fetch)).resolves.toEqual(items)
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.pathname).toBe('/Items')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ userId: 'u1', filters: 'IsPlayed', includeItemTypes: 'Audio', sortBy: 'DatePlayed', sortOrder: 'Descending', enableUserData: 'true', recursive: 'true' })
  })

  it('adds with POST and removes with DELETE, following no redirect, and reads what Jellyfin holds', async () => {
    const fetcher = answer({ IsFavorite: true })
    await expect(saveFavourite(session, 'it 1', true, undefined, fetcher as unknown as typeof fetch)).resolves.toBe(true)
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ IsFavorite: false })))
    await expect(saveFavourite(session, 'it1', false, undefined, fetcher as unknown as typeof fetch)).resolves.toBe(false)
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method, init?.redirect])).toEqual([
      ['https://jf.example/UserFavoriteItems/it%201?userId=u1', 'POST', 'manual'],
      ['https://jf.example/UserFavoriteItems/it1?userId=u1', 'DELETE', 'manual'],
    ])
  })

  it('refuses without the token in the error', async () => {
    const fetcher = jest.fn(async () => new Response('', { status: 500 }))
    const error = await saveFavourite(session, 'it1', true, undefined, fetcher as unknown as typeof fetch).catch((caught: Error) => caught)
    expect(error).toMatchObject({ message: 'Jellyfin answered 500.' })
    expect(JSON.stringify(error)).not.toContain('jf_secret')
  })
})
