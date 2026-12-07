import type { ChangeTopic } from '@/api/events'

// Every query key starts with the server area it reads: ['movies', 'list'], ['tv', 'detail', id], ['downloads', 'queue'].
export type QueryRoot = 'auth' | 'movies' | 'tv' | 'music' | 'subtitles' | 'downloads' | 'torrents' | 'requests' | 'explore' | 'calendar' | 'alerts' | 'home' | 'playback'

declare module '@tanstack/react-query' {
  interface Register {
    queryKey: readonly [QueryRoot, ...unknown[]]
  }
}

// The roots a change event makes stale; screens built from several areas (calendar, explore, home) follow their sources.
export const staleAfter: Record<ChangeTopic, QueryRoot[]> = {
  movies: ['movies', 'calendar', 'explore', 'home'],
  tv: ['tv', 'calendar', 'explore', 'home'],
  music: ['music', 'calendar', 'home'],
  subtitles: ['subtitles'],
  downloads: ['downloads', 'home'],
  torrents: ['torrents', 'home'],
  requests: ['requests', 'explore', 'home'],
  alerts: ['alerts', 'home'],
}
