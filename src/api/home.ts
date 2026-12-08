import { ApiError, type ApiClient } from '@/api/client'

// The signed-in person's Jellyfin Continue watching and Next up rows.
// Mirrors backend/internal/movies/jellyfin_home.go and backend/internal/api/home.go.

// One movie or episode from Jellyfin; libraryId is present when the server matched the item to the library.
export type JellyfinItem = {
  // The Jellyfin item id.
  id: string
  mediaType: 'movie' | 'tv'
  // The movie title, or the series title for an episode.
  title: string
  episodeTitle?: string
  season?: number
  episode?: number
  year?: number
  // Watched percentage 0–100; 0 or omitted for Next up.
  progress?: number
  minutesLeft?: number
  // Constellarr artwork ("/api/v1/…") or a public Jellyfin image URL; empty without a match or public address.
  image: string
  // The item on the public Jellyfin URL; empty without a public Jellyfin address.
  url: string
  libraryId?: string
  episodeId?: string
}

export type JellyfinRows = { continueWatching: JellyfinItem[]; nextUp: JellyfinItem[]; error?: string }

const list = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

// A server without the endpoint (404) answers like one without Jellyfin or a linked user: no rows.
export async function getJellyfinRows(client: ApiClient, signal?: AbortSignal): Promise<JellyfinRows> {
  try {
    const rows = await client.get<Partial<JellyfinRows> | undefined>('/home/jellyfin', { signal })
    return { continueWatching: list(rows?.continueWatching), nextUp: list(rows?.nextUp), ...(rows?.error ? { error: rows.error } : {}) }
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'notFound') return { continueWatching: [], nextUp: [] }
    throw error
  }
}
