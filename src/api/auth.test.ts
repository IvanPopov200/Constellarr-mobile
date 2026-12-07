import { pair, revokeDevice, signIn, status } from '@/api/auth'
import { createClient } from '@/api/client'

const answering = (status: number, body: string | null) => jest.fn(async () => new Response(body, { status })) as unknown as typeof fetch
const client = (fetcher: typeof fetch, token = '') => createClient({ serverURL: 'http://nas:8080', token }, fetcher)
const sent = (fetcher: typeof fetch) => (fetcher as jest.Mock).mock.calls[0] as [string, RequestInit]

describe('status', () => {
  it('reads first-run state and whether Jellyfin sign-in is offered', async () => {
    const fetcher = answering(200, '{"setupRequired":false,"authenticated":false,"jellyfin":true,"user":null}')
    await expect(status(client(fetcher))).resolves.toEqual({ setupRequired: false, jellyfin: true })
    expect(sent(fetcher)[0]).toBe('http://nas:8080/api/v1/auth/status')
  })

  it('treats a server without the jellyfin flag as one without Jellyfin sign-in', async () => {
    await expect(status(client(answering(200, '{"setupRequired":true}')))).resolves.toEqual({ setupRequired: true, jellyfin: false })
  })

  it.each([
    [200, '<html>router login</html>'],
    [200, '{"status":"ok"}'],
    [404, 'not found'],
    [401, ''],
  ])('reports HTTP %i %j as not a Constellarr server', async (code, body) => {
    await expect(status(client(answering(code, body)))).rejects.toMatchObject({ kind: 'notFound' })
  })

  it('keeps an unreachable server distinct from a wrong one', async () => {
    const fetcher = jest.fn(async () => {
      throw new TypeError('Network request failed')
    }) as unknown as typeof fetch
    await expect(status(client(fetcher))).rejects.toMatchObject({ kind: 'network' })
  })
})

describe('device sign-in', () => {
  const access = '{"user":{"id":"u1","name":"ivan"},"token":"ctlr_new","id":"t1"}'

  it('signs in with a name, password, method, and the device name', async () => {
    const fetcher = answering(200, access)
    await expect(signIn(client(fetcher), { name: 'ivan', password: 'pw', method: 'jellyfin', device: 'Pixel 9' })).resolves.toMatchObject({ token: 'ctlr_new', id: 't1' })
    const [url, init] = sent(fetcher)
    expect(url).toBe('http://nas:8080/api/v1/auth/devices')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ name: 'ivan', password: 'pw', method: 'jellyfin', device: 'Pixel 9' })
  })

  it('pairs with a code from the web app', async () => {
    const fetcher = answering(200, access)
    await pair(client(fetcher), { code: 'ABC234', device: 'iPhone' })
    const [url, init] = sent(fetcher)
    expect(url).toBe('http://nas:8080/api/v1/auth/devices/pair')
    expect(JSON.parse(init.body as string)).toEqual({ code: 'ABC234', device: 'iPhone' })
  })

  it('revokes only the token it sends', async () => {
    const fetcher = answering(204, null)
    await revokeDevice(client(fetcher, 'ctlr_mine'))
    const [url, init] = sent(fetcher)
    expect(url).toBe('http://nas:8080/api/v1/auth/devices/current')
    expect(init).toMatchObject({ method: 'DELETE', headers: { Authorization: 'Bearer ctlr_mine' } })
  })
})
