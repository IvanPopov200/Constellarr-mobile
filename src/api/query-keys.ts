import type { ChangeTopic } from '@/api/events'

// Every query key starts with the server area it reads: ['movies', 'list'], ['tv', 'detail', id], ['downloads', 'queue'].
export type QueryRoot = 'auth' | 'movies' | 'tv' | 'music' | 'subtitles' | 'downloads' | 'torrents' | 'requests' | 'recommendations' | 'explore' | 'calendar' | 'alerts' | 'home' | 'playback' | 'artwork'

declare module '@tanstack/react-query' {
  interface Register {
    queryKey: readonly [QueryRoot, ...unknown[]]
  }
}

// The roots a change event makes stale; screens built from several areas (calendar, explore, home) follow their sources.
// A finished import publishes only a library change, yet ends a transfer's Importing state, so transfers follow the library too.
export const staleAfter: Record<ChangeTopic, QueryRoot[]> = {
  movies: ['movies', 'calendar', 'explore', 'home', 'downloads', 'torrents'],
  tv: ['tv', 'calendar', 'explore', 'home', 'downloads', 'torrents'],
  music: ['music', 'calendar', 'home', 'downloads', 'torrents'],
  subtitles: ['subtitles'],
  downloads: ['downloads', 'home'],
  torrents: ['torrents', 'home'],
  requests: ['requests', 'explore', 'home', 'recommendations'],
  recommendations: ['recommendations'],
  alerts: ['alerts', 'home'],
}
