import { artworkURL, audioItems, audioSource, playsOriginal } from '@/api/jellyfin'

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
