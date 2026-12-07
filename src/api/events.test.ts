import { createClient } from '@/api/client'
import { parseEvents, streamEvents, type ServerEvent } from '@/api/events'

describe('parseEvents', () => {
  it('reads changes, progress, and resync, and skips comments and unknown topics', () => {
    const text = ': connected\n\nevent: movies\ndata: {"id":"m1"}\n\nevent: torrents\ndata: {}\n\nevent: progress\ndata: {"topic":"torrents","id":"t1","state":"downloading","percent":42.5,"bytesPerSecond":1048576,"remainingSeconds":90}\n\nevent: weather\ndata: {}\n\nevent: resync\ndata: {}\n\n'
    expect(parseEvents(text)).toEqual({
      events: [
        { topic: 'movies', id: 'm1' },
        { topic: 'torrents', id: undefined },
        { topic: 'progress', transfer: { topic: 'torrents', id: 't1', state: 'downloading', percent: 42.5, bytesPerSecond: 1048576, remainingSeconds: 90 } },
        { topic: 'resync' },
      ],
      rest: '',
    })
  })

  it('keeps an unfinished event for the next chunk and accepts CRLF', () => {
    const first = parseEvents('event: tv\r\ndata: {"id":"s1"}\r\n\r\nevent: mus')
    expect(first.events).toEqual([{ topic: 'tv', id: 's1' }])
    expect(parseEvents(`${first.rest}ic\ndata: {"id":"a1"}\n\n`).events).toEqual([{ topic: 'music', id: 'a1' }])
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
      return new Response(body, { status: 200 })
    })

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

  it('reports an unreachable server without leaking the token', async () => {
    const failing = jest.fn(async () => {
      throw new TypeError('failed for ctlr_secret')
    })
    const failure = await streamEvents(client, jest.fn(), jest.fn(), new AbortController().signal, failing as never).catch((error: Error) => error)
    expect(failure).toMatchObject({ kind: 'network' })
    expect((failure as Error).message).not.toContain('ctlr_secret')
  })
})
