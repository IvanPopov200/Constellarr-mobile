import { createClient } from '@/api/client'
import { musicSupported, playbackSupported } from '@/api/playback'

const client = (answer: (url: string) => Response) => createClient({ serverURL: 'http://nas:8080', token: 't' }, jest.fn(async (url: string) => answer(url)) as unknown as typeof fetch)

describe('playbackSupported', () => {
  it.each([
    [200, 'supported'],
    // The route exists; the player explains an unlinked account or Jellyfin being down.
    [409, 'supported'],
    [502, 'supported'],
    // The server gives the session only to a phone's own sign-in, so a pasted API token is refused for good.
    [403, 'forbidden'],
    // A server without the playback routes.
    [404, 'unsupported'],
  ])('reads HTTP %i from the session endpoint as %s', async (status, supported) => {
    const asked: string[] = []
    const answer = (url: string) => (asked.push(url), new Response('{"accessToken":"jf_secret"}', { status }))
    await expect(playbackSupported(client(answer))).resolves.toBe(supported)
    expect(asked).toEqual(['http://nas:8080/api/v1/playback/session'])
  })

  it('leaves an unreachable server undecided', async () => {
    const offline = createClient({ serverURL: 'http://nas:8080', token: 't' }, jest.fn(async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch)
    await expect(playbackSupported(offline)).rejects.toMatchObject({ kind: 'network' })
  })
})

describe('musicSupported', () => {
  const server = (session: number, music: number) => client((url) => new Response('{}', { status: url.endsWith('/music/playback') ? music : session }))

  it.each([
    [200, 200, 'supported'],
    // Jellyfin is not connected; pressing Play explains it.
    [200, 409, 'supported'],
    // Streams films but is older than music playback.
    [200, 404, 'unsupported'],
    [404, 404, 'unsupported'],
    [403, 200, 'forbidden'],
  ])('reads session %i and music %i as %s', async (session, music, supported) => {
    await expect(musicSupported(server(session, music))).resolves.toBe(supported)
  })
})
