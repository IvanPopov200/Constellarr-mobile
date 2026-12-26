import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useFocusEffect, type Href } from 'expo-router'
import { useCallback, useRef } from 'react'

import { getJellyfinRows, type JellyfinItem, type JellyfinRows } from '@/api/home'
import type { PlaybackTarget } from '@/api/playback'
import { useApi, useSession } from '@/session/session'
import { formatDuration } from '@/ui/format'
import { routes } from '@/ui/routes'

const key = ['home', 'jellyfin'] as const

// What the person is in the middle of, for Home and the title pages. Watching moves it on and no server event says so, so
// coming back to the screen reloads it.
export function useWatching() {
  const client = useApi()
  const queries = useQueryClient()
  const allowed = useSession().can('library.read')
  const shown = useRef(false)
  useFocusEffect(
    useCallback(() => {
      if (shown.current && allowed) void queries.invalidateQueries({ queryKey: key })
      shown.current = true
    }, [queries, allowed]),
  )
  return useQuery({ queryKey: key, queryFn: ({ signal }) => getJellyfinRows(client, signal), enabled: allowed })
}

// Matched movies (and episodes with an episodeId) play directly in the app.
export function jellyfinTarget(item: JellyfinItem): PlaybackTarget | null {
  if (item.mediaType === 'movie') return item.libraryId ? { kind: 'movie', id: item.libraryId } : null
  return item.libraryId && item.episodeId ? { kind: 'episode', seriesId: item.libraryId, episodeId: item.episodeId } : null
}

// The library page of a matched item: the movie, or the episode, its season or its series, as closely as the server matched it.
export function jellyfinHref({ mediaType, libraryId, episodeId, season }: JellyfinItem): Href | null {
  if (!libraryId) return null
  if (mediaType === 'movie') return routes.movie(libraryId)
  if (episodeId) return routes.episode(libraryId, episodeId)
  return season !== undefined ? routes.season(libraryId, season) : routes.series(libraryId)
}

const pad = (value: number) => String(value).padStart(2, '0')

export const episodeLabel = ({ season, episode }: JellyfinItem) => (season !== undefined && episode !== undefined ? `S${pad(season)}E${pad(episode)}` : '')

export const watchedPercent = ({ progress = 0 }: JellyfinItem) => (Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : 0)

export const timeLeft = ({ minutesLeft = 0 }: JellyfinItem) => (minutesLeft > 0 ? `${formatDuration(minutesLeft * 60)} left` : '')

// Where the person is in one library title: the movie or episode they paused, or the episode of a series that comes next.
export function progressOf(rows: JellyfinRows | undefined, libraryId: string, episodeId?: string) {
  const matches = (item: JellyfinItem) => item.libraryId === libraryId && (episodeId === undefined || item.episodeId === episodeId)
  const paused = rows?.continueWatching.find(matches)
  return paused ? { item: paused, paused: true } : { item: rows?.nextUp.find(matches), paused: false }
}
