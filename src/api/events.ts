import { fetch as streamingFetch } from 'expo/fetch'

import { ApiError, type ApiClient } from '@/api/client'

// Topics of GET /api/v1/events (backend/internal/events); the server sends only those the account may read.
export type ChangeTopic = 'downloads' | 'torrents' | 'movies' | 'tv' | 'music' | 'subtitles' | 'requests' | 'alerts'

// Live state of one Usenet download (topic "downloads") or torrent ("torrents"), at most once a second per transfer.
export type Transfer = { topic: 'downloads' | 'torrents'; id: string; state: string; percent: number; bytesPerSecond: number; remainingSeconds: number }

// A change names its topic and, when only one item changed, that item; resync means events were dropped and everything may be stale.
export type ServerEvent = { topic: ChangeTopic; id?: string } | { topic: 'progress'; transfer: Transfer } | { topic: 'resync' }

const topics = new Set(['downloads', 'torrents', 'movies', 'tv', 'music', 'subtitles', 'requests', 'alerts', 'progress', 'resync'])

// Splits server-sent event text into complete events and the unfinished tail to carry into the next chunk.
export function parseEvents(text: string): { events: ServerEvent[]; rest: string } {
  const blocks = text.replace(/\r\n?/g, '\n').split('\n\n')
  const rest = blocks.pop() ?? ''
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
    else if (topic === 'resync') events.push({ topic })
    else events.push({ topic: topic as ChangeTopic, id: typeof payload.id === 'string' && payload.id ? payload.id : undefined })
  }
  return { events, rest }
}

// Holds the stream open until it ends, fails, or signal aborts; onOpen fires once the server accepted it.
export async function streamEvents(client: ApiClient, onOpen: () => void, onEvent: (event: ServerEvent) => void, signal: AbortSignal, fetcher = streamingFetch) {
  const { uri, headers } = client.authorized('/events')
  let response: Awaited<ReturnType<typeof fetcher>>
  try {
    response = await fetcher(uri, { headers: { ...headers, Accept: 'text/event-stream' }, signal })
  } catch (error) {
    if (signal.aborted) return
    throw new ApiError('network', 'The server could not be reached.')
  }
  if (!response.ok || !response.body) throw new ApiError(response.status === 401 ? 'unauthorized' : 'server', `The event stream answered ${response.status}.`, response.status)
  onOpen()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const parsed = parseEvents(rest + decoder.decode(value, { stream: true }))
      rest = parsed.rest
      parsed.events.forEach(onEvent)
    }
  } catch (error) {
    if (!signal.aborted) throw new ApiError('network', 'The event stream was interrupted.')
  }
}
