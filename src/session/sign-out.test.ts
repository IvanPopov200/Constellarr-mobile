import { createClient } from '@/api/client'
import { signOut } from '@/session/sign-out'

const client = (fetcher: typeof fetch) => createClient({ serverURL: 'http://nas:8080', token: 'ctlr_mine' }, fetcher)
const answering = (status: number) => jest.fn(async () => new Response(status === 204 ? null : '{"error":"x"}', { status })) as unknown as typeof fetch

describe('signOut', () => {
  it('revokes the token on the server, then forgets it', async () => {
    const forget = jest.fn(async () => undefined)
    await expect(signOut(client(answering(204)), forget)).resolves.toBe(true)
    expect(forget).toHaveBeenCalled()
  })

  it('counts a token the server already refuses as revoked', async () => {
    await expect(signOut(client(answering(401)), async () => undefined)).resolves.toBe(true)
  })

  it.each([
    ['unreachable', jest.fn(async () => Promise.reject(new TypeError('Network request failed'))) as unknown as typeof fetch],
    ['failing', answering(500)],
  ])('still signs out locally when the server is %s, and says the token was not revoked', async (_, fetcher) => {
    const forget = jest.fn(async () => undefined)
    await expect(signOut(client(fetcher), forget)).resolves.toBe(false)
    expect(forget).toHaveBeenCalled()
  })

  it('gives up on a server that never answers', async () => {
    const hanging = jest.fn(
      (_: string, init: RequestInit) => new Promise<Response>((__, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    ) as unknown as typeof fetch
    const forget = jest.fn(async () => undefined)
    await expect(signOut(client(hanging), forget, 10)).resolves.toBe(false)
    expect(forget).toHaveBeenCalled()
  })
})
