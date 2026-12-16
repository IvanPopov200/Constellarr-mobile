import { createClient } from '@/api/client'
import { parseEvents, streamEvents, type ServerEvent } from '@/api/events'

describe('parseEvents', () => {
  it('reads changes, progress, and resync, and skips comments and unknown topics', () => {
    const text = ': connected\n\nevent: movies\ndata: {"id":"m1"}\n\nevent: recommendations\ndata: {}\n\nevent: torrents\ndata: {}\n\nevent: progress\ndata: {"topic":"torrents","id":"t1","state":"downloading","percent":42.5,"bytesPerSecond":1048576,"remainingSeconds":90}\n\nevent: weather\ndata: {}\n\nevent: resync\ndata: {}\n\n'
    expect(parseEvents(text)).toEqual({
      events: [
        { topic: 'movies', id: 'm1' },
        { topic: 'recommendations', id: undefined },
        { topic: 'torrents', id: undefined },
        { topic: 'progress', transfer: { topic: 'torrents', id: 't1', state: 'downloading', percent: 42.5, bytesPerSecond: 1048576, remainingSeconds: 90 } },
        { topic: 'resync' },
      ],
      rest: '',
    })
  })

  it('reads account and signed-out with or without data', () => {
    expect(parseEvents('event: account\ndata:\n\nevent: signed-out\ndata: {}\n\n').events).toEqual([{ topic: 'account' }, { topic: 'signed-out' }])
  })

  it('keeps an unfinished event for the next chunk and accepts CRLF', () => {
    const first = parseEvents('event: tv\r\ndata: {"id":"s1"}\r\n\r\nevent: mus')
    expect(first.events).toEqual([{ topic: 'tv', id: 's1' }])
    expect(parseEvents(`${first.rest}ic\ndata: {"id":"a1"}\n\n`).events).toEqual([{ topic: 'music', id: 'a1' }])
  })

  it('holds a line break split between its \\r and \\n until the next chunk', () => {
    const first = parseEvents('event: progress\r')
    expect(first.events).toEqual([])
    const second = parseEvents(`${first.rest}\ndata: {"topic":"downloads","id":"d1","state":"downloading","percent":5,"bytesPerSecond":10,"remainingSeconds":60}\r\n\r\n`)
    expect(second.events).toEqual([{ topic: 'progress', transfer: { topic: 'downloads', id: 'd1', state: 'downloading', percent: 5, bytesPerSecond: 10, remainingSeconds: 60 } }])
  })

  it('drops an event whose data is not JSON', () => {
    expect(parseEvents('event: movies\ndata: {oops\n\n').events).toEqual([])
  })
})

describe('streamEvents', () => {
  const client = createClient({ serverURL: 'http://nas:8080', token: 'ctlr_secret' })
  const streaming = (...chunks: string[]) =>
    jest.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          chunks.forEach((chunk) => controller.enqueue(new TextEncoder().encode(chunk)))
          controller.close()
        },
      })
      return new Response(body, { status: 200, headers: events })
    })
  const events = { 'Content-Type': 'text/event-stream' }
  // A stream that stays open; push sends a chunk, and cancelled records that the app released it.
  const open = () => {
    let push = (_: string) => undefined as void
    const cancelled = jest.fn()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (chunk) => controller.enqueue(new TextEncoder().encode(chunk))
      },
      cancel: cancelled,
    })
    let signal: AbortSignal | undefined
    const fetcher = jest.fn(async (_: string, init: { signal: AbortSignal }) => {
      signal = init.signal
      // The body is handed over as-is, so cancelling the reader reaches it directly.
      return { ok: true, status: 200, headers: new Headers(events), body }
    })
    return { fetcher, push: (chunk: string) => push(chunk), cancelled, attempt: () => signal }
  }

  afterEach(() => jest.useRealTimers())

  it('opens the stream with the token in a header and delivers events split across chunks', async () => {
    const fetcher = streaming('event: down', 'loads\ndata: {"id":"d1"}\n\n')
    const onOpen = jest.fn()
    const events: ServerEvent[] = []
    await streamEvents(client, onOpen, (event) => events.push(event), new AbortController().signal, fetcher as never)
    expect(fetcher).toHaveBeenCalledWith('http://nas:8080/api/v1/events', expect.objectContaining({ headers: { Authorization: 'Bearer ctlr_secret', Accept: 'text/event-stream' } }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(events).toEqual([{ topic: 'downloads', id: 'd1' }])
  })

  it('reports a refused stream without opening it', async () => {
    const onOpen = jest.fn()
    const refused = jest.fn(async () => new Response('{"error":"authentication required"}', { status: 401 }))
    await expect(streamEvents(client, onOpen, jest.fn(), new AbortController().signal, refused as never)).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('never follows a redirect, and says it was one', async () => {
    const onOpen = jest.fn()
    const moved = jest.fn(async () => new Response(null, { status: 308, headers: { Location: 'https://nas/api/v1/events' } }))
    await expect(streamEvents(client, onOpen, jest.fn(), new AbortController().signal, moved as never)).rejects.toMatchObject({ kind: 'redirected', message: expect.stringContaining('forwards to https://nas,') })
    expect(moved).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'manual' }))
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('reports an unreachable server without leaking the token', async () => {
    const failing = jest.fn(async () => {
      throw new TypeError('failed for ctlr_secret')
    })
    const failure = await streamEvents(client, jest.fn(), jest.fn(), new AbortController().signal, failing as never).catch((error: Error) => error)
    expect(failure).toMatchObject({ kind: 'network' })
    expect((failure as Error).message).not.toContain('ctlr_secret')
  })

  it('refuses an answer that is not an event stream, such as a proxy login page', async () => {
    const onOpen = jest.fn()
    const page = jest.fn(async () => new Response('<html>Sign in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    await expect(streamEvents(client, onOpen, jest.fn(), new AbortController().signal, page as never)).rejects.toMatchObject({ kind: 'server' })
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('stays open while heartbeats arrive and gives up, releasing the stream, once they stop', async () => {
    jest.useFakeTimers()
    const stream = open()
    const outcome = jest.fn()
    streamEvents(client, jest.fn(), jest.fn(), new AbortController().signal, stream.fetcher as never, 50_000).then(outcome, outcome)
    for (let beat = 0; beat < 4; beat++) {
      await jest.advanceTimersByTimeAsync(20_000)
      stream.push(': keep-alive\n\n')
    }
    expect(outcome).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(50_000)
    expect(outcome).toHaveBeenCalledWith(expect.objectContaining({ kind: 'network', message: 'The event stream went quiet.' }))
    expect(stream.attempt()?.aborted).toBe(true)
    expect(stream.cancelled).toHaveBeenCalled()
  })

  it('releases the stream when a listener throws', async () => {
    const stream = open()
    stream.push('event: movies\ndata: {}\n\n')
    const result = streamEvents(
      client,
      jest.fn(),
      () => {
        throw new Error('listener failed')
      },
      new AbortController().signal,
      stream.fetcher as never,
    )
    await expect(result).rejects.toMatchObject({ kind: 'network' })
    expect(stream.attempt()?.aborted).toBe(true)
    expect(stream.cancelled).toHaveBeenCalled()
  })

  it('opens only once the first frame arrives, since a proxy may forward headers and hold the body', async () => {
    const stream = open()
    const onOpen = jest.fn()
    const controller = new AbortController()
    const result = streamEvents(client, onOpen, jest.fn(), controller.signal, stream.fetcher as never)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onOpen).not.toHaveBeenCalled()
    stream.push(': connected\n\n')
    await new Promise((resolve) => setTimeout(resolve, 0))
    stream.push(': keep-alive\n\n')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onOpen).toHaveBeenCalledTimes(1)
    controller.abort()
    await result
  })

  it('delivers no event read after the app closed it', async () => {
    const stream = open()
    const controller = new AbortController()
    const onEvent = jest.fn()
    stream.push('event: movies\ndata: {}\n\nevent: tv\ndata: {}\n\n')
    await streamEvents(client, jest.fn(), (event) => (onEvent(event), controller.abort()), controller.signal, stream.fetcher as never)
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it('opens nothing when the app closed it while the server was answering', async () => {
    const stream = open()
    const controller = new AbortController()
    const onOpen = jest.fn()
    stream.push(': connected\n\n')
    const fetcher = jest.fn(async (uri: string, init: { signal: AbortSignal }) => {
      const response = await stream.fetcher(uri, init)
      controller.abort()
      return response
    })
    await expect(streamEvents(client, onOpen, jest.fn(), controller.signal, fetcher as never)).resolves.toBeUndefined()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('ends quietly when the app closes it', async () => {
    const stream = open()
    const controller = new AbortController()
    stream.push(': connected\n\n')
    const result = streamEvents(client, () => setTimeout(() => controller.abort(), 0), jest.fn(), controller.signal, stream.fetcher as never)
    await expect(result).resolves.toBeUndefined()
    expect(stream.attempt()?.aborted).toBe(true)
  })
})
