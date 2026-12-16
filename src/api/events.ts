import { fetch as streamingFetch } from 'expo/fetch'

import { ApiError, redirection, type ApiClient } from '@/api/client'

// Topics of GET /api/v1/events (backend/internal/events); the server sends only those the account may read.
export type ChangeTopic = 'downloads' | 'torrents' | 'movies' | 'tv' | 'music' | 'subtitles' | 'requests' | 'recommendations' | 'alerts'

// Live state of one Usenet download (topic "downloads") or torrent ("torrents"), at most once a second per transfer.
export type Transfer = {
  topic: 'downloads' | 'torrents'
  id: string
  state: string
  percent: number
  bytesPerSecond: number
  remainingSeconds: number
  uploadBytesPerSecond?: number
  uploaded?: number
  peers?: number
  seeds?: number
  seedingSeconds?: number
}

// A change names its topic and, when only one item changed, that item; resync means events were dropped and everything may be
// stale. account (the account's permissions changed) and signed-out (the token stopped working) are Constellarr-backlog#43.
export type ServerEvent = { topic: ChangeTopic; id?: string } | { topic: 'progress'; transfer: Transfer } | { topic: 'resync' | 'account' | 'signed-out' }

const topics = new Set(['downloads', 'torrents', 'movies', 'tv', 'music', 'subtitles', 'requests', 'recommendations', 'alerts', 'progress', 'resync', 'account', 'signed-out'])
const signals = new Set(['resync', 'account', 'signed-out'])

// Splits server-sent event text into complete events and the unfinished tail to carry into the next chunk.
export function parseEvents(text: string): { events: ServerEvent[]; rest: string } {
  // A chunk may end between the \r and \n of one line break, so a trailing \r waits for the next chunk.
  const held = text.endsWith('\r') ? '\r' : ''
  const blocks = text.slice(0, text.length - held.length).replace(/\r\n?/g, '\n').split('\n\n')
  const rest = (blocks.pop() ?? '') + held
  const events: ServerEvent[] = []
  for (const block of blocks) {
    let topic = 'message'
    let data = ''
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) topic = line.slice(6).trim()
      else if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (!topics.has(topic)) continue
    let payload: Record<string, unknown> = {}
    try {
      payload = data ? JSON.parse(data) : {}
    } catch {
      continue
    }
    if (topic === 'progress') events.push({ topic, transfer: payload as Transfer })
    else if (signals.has(topic)) events.push({ topic: topic as 'resync' | 'account' | 'signed-out' })
    else events.push({ topic: topic as ChangeTopic, id: typeof payload.id === 'string' && payload.id ? payload.id : undefined })
  }
  return { events, rest }
}

// Holds the stream open until it ends, fails, goes quiet for idleMs, or signal aborts; onOpen fires at the first bytes of the
// body, since a buffering proxy forwards the headers and holds the rest. Nothing is delivered once signal aborts.
// The server comments every 20 s (backend/internal/api/events.go), so silence means a proxy stopped forwarding.
export async function streamEvents(client: ApiClient, onOpen: () => void, onEvent: (event: ServerEvent) => void, signal: AbortSignal, fetcher = streamingFetch, idleMs = 50_000) {
  const { uri, headers } = client.authorized('/events')
  // Each attempt is aborted and its body released when it finishes for any reason, including a listener that throws.
  const attempt = new AbortController()
  const abort = () => attempt.abort()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  attempt.signal.addEventListener('abort', () => reader?.cancel().catch(() => undefined))
  signal.addEventListener('abort', abort)
  let timer: ReturnType<typeof setTimeout> | undefined
  const quiet = <T>(work: Promise<T>) =>
    Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new ApiError('network', 'The event stream went quiet.')), idleMs)))]).finally(() => clearTimeout(timer))
  try {
    let response: Awaited<ReturnType<typeof fetcher>>
    try {
      response = await quiet(fetcher(uri, { headers: { ...headers, Accept: 'text/event-stream' }, redirect: 'manual', signal: attempt.signal }))
    } catch {
      if (signal.aborted) return
      throw new ApiError('network', 'The server could not be reached.')
    }
    if (signal.aborted) return
    const redirected = redirection(uri, response)
    if (redirected) throw redirected
    if (!response.ok || !response.body) throw new ApiError(response.status === 401 ? 'unauthorized' : 'server', `The event stream answered ${response.status}.`, response.status)
    if (!response.headers.get('content-type')?.startsWith('text/event-stream')) throw new ApiError('server', 'The event stream answered with something other than events.')
    reader = response.body.getReader()
    const decoder = new TextDecoder()
    let rest: string | undefined
    for (;;) {
      const { done, value } = await quiet(reader.read())
      if (done || signal.aborted) return
      if (rest === undefined) onOpen()
      const parsed = parseEvents((rest ?? '') + decoder.decode(value, { stream: true }))
      rest = parsed.rest
      for (const event of parsed.events) if (!signal.aborted) onEvent(event)
    }
  } catch (error) {
    if (signal.aborted) return
    throw error instanceof ApiError ? error : new ApiError('network', 'The event stream was interrupted.')
  } finally {
    signal.removeEventListener('abort', abort)
    attempt.abort()
  }
}
