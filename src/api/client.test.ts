import { ApiError, apiURL, createClient } from '@/api/client'

const connection = { serverURL: 'http://nas:8080/', token: 'ctlr_secret' }

const answering = (status: number, body: string) => jest.fn(async () => new Response(body, { status })) as unknown as typeof fetch

describe('apiURL', () => {
  it('joins the server address, the API root, and only the query values that are set', () => {
    expect(apiURL('http://nas:8080/base/', '/movies', { q: 'a b', page: 2, missing: undefined })).toBe('http://nas:8080/base/api/v1/movies?q=a%20b&page=2')
  })
})

describe('createClient', () => {
  it('sends the bearer token and returns the decoded body', async () => {
    const fetcher = answering(200, '{"name":"ivan"}')
    await expect(createClient(connection, fetcher).get('/auth/me')).resolves.toEqual({ name: 'ivan' })
    expect(fetcher).toHaveBeenCalledWith('http://nas:8080/api/v1/auth/me', expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer ctlr_secret' } }))
  })

  it('sends writes as JSON even when there is nothing to say', async () => {
    const fetcher = answering(200, '')
    await createClient(connection, fetcher).post('/downloads/7/pause')
    expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: '{}', headers: expect.objectContaining({ 'Content-Type': 'application/json' }) }))
  })

  it('hands the headers of a successful answer to whoever asks for them', async () => {
    const fetcher = jest.fn(async () => new Response('[]', { status: 200, headers: { 'X-Indexer-Failures': '%5B%5D' } })) as unknown as typeof fetch
    const onHeaders = jest.fn()
    await createClient(connection, fetcher).post('/movies/m1/search', undefined, { onHeaders })
    expect(onHeaders.mock.calls[0][0].get('X-Indexer-Failures')).toBe('%5B%5D')
    await createClient(connection, answering(500, '{}')).get('/movies', { onHeaders }).catch(() => undefined)
    expect(onHeaders).toHaveBeenCalledTimes(1)
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'notFound'],
    [429, 'rateLimited'],
    [400, 'invalid'],
    [502, 'server'],
  ])('turns HTTP %i into a %s error carrying the server message', async (status, kind) => {
    const failure = await createClient(connection, answering(status, '{"error":"the reason"}')).get('/movies').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    expect(failure).toMatchObject({ kind, status, message: 'the reason' })
  })

  it('reports an unreachable server without leaking the token', async () => {
    const fetcher = jest.fn(async () => {
      throw new TypeError('Network request failed for ctlr_secret')
    }) as unknown as typeof fetch
    const failure = await createClient(connection, fetcher).get('/movies').catch((error: unknown) => error)
    expect(failure).toMatchObject({ kind: 'network' })
    expect((failure as Error).message).not.toContain('ctlr_secret')
  })
})

describe('redirects', () => {
  const redirecting = (location?: string) => jest.fn(async () => new Response(null, { status: 307, headers: location ? { Location: location } : {} })) as unknown as typeof fetch

  it('never follows one, so a password is not resent where the warning never looked', async () => {
    const fetcher = redirecting('http://nas.example.com/api/v1/auth/devices')
    const failure = await createClient({ serverURL: 'https://nas.example.com', token: '' }, fetcher).post('/auth/devices', { password: 'secret' }).catch((error: unknown) => error)
    expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'manual' }))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(failure).toMatchObject({ kind: 'redirected', status: 307, message: expect.stringContaining('forwards to http://nas.example.com, which') })
  })

  it('names the final address relative to the request, less the API path', async () => {
    const failure = await createClient(connection, redirecting('/constellarr/api/v1/movies')).get('/movies').catch((error: unknown) => error)
    expect((failure as Error).message).toContain('forwards to http://nas:8080/constellarr, which')
  })

  it('suggests no address when the destination is the one entered, another page, or cannot be told', async () => {
    const opaque = jest.fn(async () => ({ type: 'opaqueredirect', status: 0, headers: new Headers() })) as unknown as typeof fetch
    const base = { serverURL: 'https://nas.example.com/Media%20Archive', token: '' }
    for (const [fetcher, serverURL] of [
      [redirecting('/Media%20Archive/api/v1/auth/status/'), base.serverURL],
      [redirecting('HTTPS://NAS.example.com:443/Media%20Archive/api/v1/auth/status'), base.serverURL],
      [redirecting('https://sso.example.com/login?next=/Media%20Archive/api/v1/auth/status'), base.serverURL],
      [redirecting('/media%2Earchive/api/v1/auth/status'), 'https://nas.example.com/media.archive'],
      [redirecting('/a%2Fb/api/v1/auth/status'), connection.serverURL],
      [redirecting(), connection.serverURL],
      [opaque, connection.serverURL],
    ] as const) {
      const failure = await createClient({ serverURL, token: '' }, fetcher).get('/auth/status').catch((error: unknown) => error)
      expect(failure).toMatchObject({ kind: 'redirected', message: expect.stringContaining('the app does not follow redirects') })
      expect((failure as Error).message).not.toContain('nas')
    }
  })

  it('suggests the address when the same API moves to another scheme, host, or base path', async () => {
    const moved = async (location: string) => ((await createClient({ serverURL: 'http://nas:8080/media', token: '' }, redirecting(location)).get('/auth/status').catch((error: unknown) => error)) as Error).message
    expect(await moved('https://nas/media/api/v1/auth/status')).toContain('forwards to https://nas/media, which')
    expect(await moved('/constellarr/api/v1/auth/status/')).toContain('forwards to http://nas:8080/constellarr, which')
    expect(await moved('/media%3barchive/api/v1/auth/status')).toContain('forwards to http://nas:8080/media%3Barchive, which')
  })
})
