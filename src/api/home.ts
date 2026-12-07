import { ApiError, type ApiClient } from '@/api/client'

// The signed-in person's Jellyfin Continue watching and Next up rows, as agreed in Constellarr-backlog#24.

// One movie or episode from Jellyfin; the Constellarr ids are present when the server matched the item to the library.
export type JellyfinItem = {
  // The Jellyfin item id.
  id: string
  kind: 'movie' | 'episode'
  // The movie, or the episode's own title.
  title: string
  seriesTitle?: string
  season?: number
  episode?: number
  // Constellarr artwork ("/api/v1/…") or an absolute URL; the series poster for an episode.
  poster: string
  // Seconds; position is 0 for a Next up item that has not been started.
  position: number
  duration: number
  lastPlayedAt?: string
  movieId?: string
  seriesId?: string
  episodeId?: string
  // The item on the public Jellyfin URL, for items Constellarr could not match.
  jellyfinURL?: string
}

export type JellyfinRows = { continueWatching: JellyfinItem[]; nextUp: JellyfinItem[] }

const list = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

// A server without the endpoint (404) answers like one without Jellyfin or a linked user: no rows.
export async function getJellyfinRows(client: ApiClient, signal?: AbortSignal): Promise<JellyfinRows> {
  try {
    const rows = await client.get<Partial<Record<keyof JellyfinRows, JellyfinItem[] | null>> | undefined>('/home/jellyfin', { signal })
    return { continueWatching: list(rows?.continueWatching), nextUp: list(rows?.nextUp) }
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'notFound') return { continueWatching: [], nextUp: [] }
    throw error
  }
}
