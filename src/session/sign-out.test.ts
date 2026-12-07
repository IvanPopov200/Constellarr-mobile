import { createClient } from '@/api/client'
import { signOut } from '@/session/sign-out'
import type { Saved } from '@/session/storage'

const minted: Saved = { serverURL: 'http://nas:8080', token: 'ctlr_mine', minted: true }
const pasted: Saved = { ...minted, token: 'ctlr_shared', minted: false }
const answering = (status: number) => jest.fn(async () => new Response(status === 204 ? null : '{"error":"x"}', { status })) as unknown as typeof fetch
const run = (connection: Saved, fetcher: typeof fetch, timeoutMs?: number) => {
  const forget = jest.fn(async (_: Saved) => undefined)
  return { forget, result: signOut(connection, createClient(connection, fetcher), forget, timeoutMs) }
}

describe('signOut', () => {
  it('forgets the connection before asking the server to revoke its token', async () => {
    const fetcher = answering(204)
    const { forget, result } = run(minted, fetcher)
    expect(forget).toHaveBeenCalledWith(minted)
    expect((fetcher as jest.Mock).mock.invocationCallOrder[0]).toBeGreaterThan(forget.mock.invocationCallOrder[0])
    await expect(result).resolves.toBe('revoked')
  })

  it('never revokes a pasted token, which other apps or scripts may share', async () => {
    const fetcher = answering(204)
    const { forget, result } = run(pasted, fetcher)
    await expect(result).resolves.toBe('kept')
    expect(forget).toHaveBeenCalledWith(pasted)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('counts a token the server already refuses as revoked', async () => {
    await expect(run(minted, answering(401)).result).resolves.toBe('revoked')
  })

  it.each([
    ['unreachable', jest.fn(async () => Promise.reject(new TypeError('Network request failed'))) as unknown as typeof fetch],
    ['failing', answering(500)],
  ])('still signs out locally when the server is %s, and says the token was not revoked', async (_, fetcher) => {
    const { forget, result } = run(minted, fetcher)
    await expect(result).resolves.toBe('unrevoked')
    expect(forget).toHaveBeenCalled()
  })

  it('gives up on a server that never answers', async () => {
    const hanging = jest.fn(
      (_: string, init: RequestInit) => new Promise<Response>((__, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    ) as unknown as typeof fetch
    await expect(run(minted, hanging, 10).result).resolves.toBe('unrevoked')
  })
})
