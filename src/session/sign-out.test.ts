import { createClient } from '@/api/client'
import { enqueueReport } from '@/api/playback'
import { signOut, signOutNote } from '@/session/sign-out'
import type { Saved } from '@/session/storage'

const minted: Saved = { serverURL: 'http://nas:8080', token: 'ctlr_mine', minted: true }
const pasted: Saved = { ...minted, token: 'ctlr_shared', minted: false }
const answering = (status: number) => jest.fn(async () => new Response(status === 204 ? null : '{"error":"x"}', { status })) as unknown as typeof fetch
const run = (connection: Saved, fetcher: typeof fetch, timeoutMs?: number, forgotten = true) => {
  const forget = jest.fn(async (_: Saved) => forgotten)
  return { forget, result: signOut(connection, createClient(connection, fetcher), forget, timeoutMs) }
}

describe('signOut', () => {
  it('forgets the connection before asking the server to revoke its token', async () => {
    const fetcher = answering(204)
    const { forget, result } = run(minted, fetcher)
    expect(forget).toHaveBeenCalledWith(minted)
    await expect(result).resolves.toEqual({ token: 'revoked', forgotten: true })
    expect((fetcher as jest.Mock).mock.invocationCallOrder[0]).toBeGreaterThan(forget.mock.invocationCallOrder[0])
  })

  it('revokes only after the song that stops has reported where, since that ends the Jellyfin sign-in', async () => {
    const order: string[] = []
    const fetcher = jest.fn(async () => (order.push('revoked'), new Response(null, { status: 204 }))) as unknown as typeof fetch
    const { result } = run(minted, fetcher)
    // Music hears of the sign-out a moment later, when the app has rendered it.
    await new Promise((resolve) => setTimeout(resolve, 20))
    void enqueueReport(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150))
      order.push('reported')
    })
    await expect(result).resolves.toEqual({ token: 'revoked', forgotten: true })
    expect(order).toEqual(['reported', 'revoked'])
  })

  it('never revokes a pasted token, which other apps or scripts may share', async () => {
    const fetcher = answering(204)
    const { forget, result } = run(pasted, fetcher)
    await expect(result).resolves.toEqual({ token: 'kept', forgotten: true })
    expect(forget).toHaveBeenCalledWith(pasted)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('counts a token the server already refuses as revoked', async () => {
    await expect(run(minted, answering(401)).result).resolves.toEqual({ token: 'revoked', forgotten: true })
  })

  it.each([
    ['unreachable', jest.fn(async () => Promise.reject(new TypeError('Network request failed'))) as unknown as typeof fetch],
    ['failing', answering(500)],
  ])('still signs out locally when the server is %s, and says the token was not revoked', async (_, fetcher) => {
    const { forget, result } = run(minted, fetcher)
    await expect(result).resolves.toEqual({ token: 'unrevoked', forgotten: true })
    expect(forget).toHaveBeenCalled()
  })

  it('gives up on a server that never answers', async () => {
    const hanging = jest.fn(
      (_: string, init: RequestInit) => new Promise<Response>((__, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    ) as unknown as typeof fetch
    await expect(run(minted, hanging, 10).result).resolves.toEqual({ token: 'unrevoked', forgotten: true })
  })
})

describe('a keystore that keeps the connection', () => {
  it('reports the sign-out as not lasting, whatever happened to the token', async () => {
    await expect(run(pasted, answering(204), undefined, false).result).resolves.toEqual({ token: 'kept', forgotten: false })
    await expect(run(minted, answering(204), undefined, false).result).resolves.toEqual({ token: 'revoked', forgotten: false })
  })

  it('tells the person, and says a pasted token still works', () => {
    expect(signOutNote({ token: 'kept', forgotten: false })).toEqual({
      title: 'Sign-out may not last',
      message: expect.stringMatching(/signed in again the next time the app opens.*pasted token was not revoked/),
    })
    expect(signOutNote({ token: 'unrevoked', forgotten: true })).toEqual({ title: 'Signed out on this phone', message: expect.stringContaining('Revocation could not be confirmed') })
    expect(signOutNote({ token: 'revoked', forgotten: true })).toBeNull()
    expect(signOutNote({ token: 'kept', forgotten: true })).toBeNull()
  })
})
