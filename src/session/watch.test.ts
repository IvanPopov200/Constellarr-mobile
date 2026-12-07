import { QueryClient, QueryObserver } from '@tanstack/react-query'

import { ApiError, createClient } from '@/api/client'
import { recheckOnRefusal, watchEvents } from '@/session/watch'

const client = createClient({ serverURL: 'http://nas:8080', token: 'ctlr_secret' })

// Each call opens a stream the test feeds with send, or answers with the given status.
const server = (...statuses: number[]) => {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetcher = jest.fn(async () => {
    const status = statuses.shift() ?? 200
    if (status !== 200) return { ok: false, status, headers: new Headers(), body: null }
    const body = new ReadableStream<Uint8Array>({ start: (controller) => void streams.push(controller) })
    return { ok: true, status, headers: new Headers({ 'Content-Type': 'text/event-stream' }), body }
  })
  const send = (text: string) => streams.at(-1)?.enqueue(new TextEncoder().encode(text))
  const drop = () => streams.at(-1)?.close()
  return { fetcher, send, drop }
}

const watch = (fetcher: jest.Mock, opened = { current: false }, connected = jest.fn()) => {
  const queries = new QueryClient()
  queries.setQueryData(['movies', 'list'], [])
  queries.setQueryData(['playback', { movieId: '7' }, 'auto'], {})
  const recheck = jest.fn()
  const onEvent = jest.fn()
  const stop = watchEvents({ client, queries, opened, onEvent, onConnected: connected, recheck, fetcher: fetcher as never })
  const invalidated = (key: readonly unknown[]) => queries.getQueryState(key as never)?.isInvalidated
  return { stop, connected, recheck, onEvent, invalidated, queries }
}
// The server's first frame, which proves the body is flowing and not held by a proxy.
const hello = ': connected\n\n'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

it('refreshes server data after a resync but leaves the playing title alone', async () => {
  const { fetcher, send } = server()
  const { stop, invalidated } = watch(fetcher)
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  send('event: resync\ndata: {}\n\n')
  await jest.advanceTimersByTimeAsync(0)
  expect(invalidated(['movies', 'list'])).toBe(true)
  expect(invalidated(['playback', { movieId: '7' }, 'auto'])).toBe(false)
  stop()
})

it('refreshes server data on reconnection but leaves the playing title alone', async () => {
  const { fetcher, send, drop } = server()
  const { stop, connected, invalidated } = watch(fetcher, { current: true })
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  await jest.advanceTimersByTimeAsync(0)
  expect(connected).toHaveBeenLastCalledWith(true)
  expect(invalidated(['movies', 'list'])).toBe(true)
  expect(invalidated(['playback', { movieId: '7' }, 'auto'])).toBe(false)
  drop()
  await jest.advanceTimersByTimeAsync(0)
  expect(connected).toHaveBeenLastCalledWith(false)
  await jest.advanceTimersByTimeAsync(2_000)
  expect(fetcher).toHaveBeenCalledTimes(2)
  stop()
})

it('asks the session to check the token when the stream is refused', async () => {
  const { fetcher } = server(401, 502)
  const { stop, recheck } = watch(fetcher)
  await jest.advanceTimersByTimeAsync(0)
  expect(recheck).toHaveBeenCalledTimes(1)
  await jest.advanceTimersByTimeAsync(2_000)
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(recheck).toHaveBeenCalledTimes(1)
  stop()
})

it('falls back to polling and reconnects when the stream goes quiet', async () => {
  const { fetcher, send } = server()
  const { stop, connected } = watch(fetcher)
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  await jest.advanceTimersByTimeAsync(0)
  expect(connected).toHaveBeenLastCalledWith(true)
  await jest.advanceTimersByTimeAsync(50_000)
  expect(connected).toHaveBeenLastCalledWith(false)
  await jest.advanceTimersByTimeAsync(2_000)
  expect(fetcher).toHaveBeenCalledTimes(2)
  stop()
})

it('keeps polling while a proxy forwards the headers but holds the body', async () => {
  const { fetcher, send } = server()
  const { stop, connected } = watch(fetcher)
  await jest.advanceTimersByTimeAsync(10_000)
  expect(connected).not.toHaveBeenCalledWith(true)
  send(hello)
  await jest.advanceTimersByTimeAsync(0)
  expect(connected).toHaveBeenLastCalledWith(true)
  stop()
})

it('lets a load under way, such as a calendar window, finish and then refetches it, rather than cancelling it', async () => {
  const { fetcher, send } = server()
  const { stop, queries } = watch(fetcher)
  const answers: (() => void)[] = []
  const signals: AbortSignal[] = []
  const observer = new QueryObserver(queries, {
    queryKey: ['calendar', 'agenda', '2026-12-07'],
    queryFn: ({ signal }) => (signals.push(signal), new Promise((resolve) => answers.push(() => resolve([])))),
  })
  const unsubscribe = observer.subscribe(() => undefined)
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  send('event: movies\ndata: {}\n\n')
  await jest.advanceTimersByTimeAsync(300)
  expect(signals).toHaveLength(1)
  expect(signals[0].aborted).toBe(false)
  answers[0]()
  await jest.advanceTimersByTimeAsync(0)
  expect(signals).toHaveLength(2)
  answers[1]()
  unsubscribe()
  stop()
})

it('refreshes an idle list at once while a slow detail of the same root is still loading', async () => {
  const { fetcher, send } = server()
  const { stop, queries } = watch(fetcher)
  let answer!: () => void
  const detail = new QueryObserver(queries, { queryKey: ['movies', 'detail', '7'], queryFn: () => new Promise((resolve) => (answer = () => resolve({}))) })
  const list = jest.fn(async () => [])
  const movies = new QueryObserver(queries, { queryKey: ['movies', 'list'], queryFn: list, staleTime: Infinity })
  const unsubscribe = [detail.subscribe(() => undefined), movies.subscribe(() => undefined)]
  await jest.advanceTimersByTimeAsync(0)
  list.mockClear()
  send(hello)
  send('event: movies\ndata: {}\n\n')
  await jest.advanceTimersByTimeAsync(300)
  expect(list).toHaveBeenCalledTimes(1)
  answer()
  unsubscribe.forEach((off) => off())
  stop()
})

it('delivers nothing and refreshes nothing once stopped, even a change already received', async () => {
  const { fetcher, send } = server()
  const { stop, onEvent, invalidated } = watch(fetcher)
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  await jest.advanceTimersByTimeAsync(0)
  send('event: movies\ndata: {}\n\n')
  stop()
  await jest.advanceTimersByTimeAsync(300)
  expect(onEvent).not.toHaveBeenCalled()
  expect(invalidated(['movies', 'list'])).toBe(false)
})

it('never reports a stopped attempt after its replacement opened', async () => {
  let answer!: (response: unknown) => void
  const late = jest.fn(() => new Promise((resolve) => (answer = resolve)))
  const connected = jest.fn()
  const first = watch(late, { current: false }, connected)
  await jest.advanceTimersByTimeAsync(0)
  first.stop()
  const { fetcher, send } = server()
  const second = watch(fetcher, { current: true }, connected)
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  await jest.advanceTimersByTimeAsync(0)
  const { fetcher: stale, drop: dropStale } = server()
  answer(await stale())
  await jest.advanceTimersByTimeAsync(0)
  dropStale()
  await jest.advanceTimersByTimeAsync(5_000)
  expect(connected).toHaveBeenLastCalledWith(true)
  expect(late).toHaveBeenCalledTimes(1)
  second.stop()
})

it('asks the session to check the account when the server announces a change to it or a sign-out', async () => {
  const { fetcher, send } = server()
  const { stop, recheck, invalidated } = watch(fetcher)
  await jest.advanceTimersByTimeAsync(0)
  send(hello)
  send('event: account\ndata: {}\n\nevent: signed-out\ndata: {}\n\n')
  await jest.advanceTimersByTimeAsync(300)
  expect(recheck).toHaveBeenCalledTimes(2)
  expect(invalidated(['movies', 'list'])).toBe(false)
  stop()
})

describe('recheckOnRefusal', () => {
  const refused = async (error: unknown) => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    const recheck = jest.fn()
    const stop = recheckOnRefusal(queries, recheck)
    await queries.fetchQuery({ queryKey: ['downloads', 'queue'], queryFn: () => Promise.reject(error) }).catch(() => undefined)
    stop()
    return recheck
  }

  it('rechecks the account after a 401 or a 403, so a lost permission hides its section', async () => {
    expect(await refused(new ApiError('unauthorized', 'x', 401))).toHaveBeenCalledTimes(1)
    expect(await refused(new ApiError('forbidden', 'x', 403))).toHaveBeenCalledTimes(1)
  })

  it('rechecks the account when a write is refused, such as pausing transfers after losing downloads.write', async () => {
    const queries = new QueryClient()
    const recheck = jest.fn()
    const stop = recheckOnRefusal(queries, recheck)
    const pause = (error: ApiError) => queries.getMutationCache().build(queries, { mutationFn: () => Promise.reject(error) }).execute(undefined).catch(() => undefined)
    await pause(new ApiError('forbidden', 'x', 403))
    await pause(new ApiError('invalid', 'x', 400))
    stop()
    expect(recheck).toHaveBeenCalledTimes(1)
  })

  it('leaves the account alone after other failures', async () => {
    expect(await refused(new ApiError('server', 'x', 502))).not.toHaveBeenCalled()
  })
})
