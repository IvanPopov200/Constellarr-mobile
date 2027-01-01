import type { Href } from 'expo-router'

import type { JobLink } from '@/api/downloads'

// What the Manage sheet is about: a title, one season or episode of a series, an artist, or an album.
export type ManageTarget =
  | { kind: 'movie' | 'series' | 'artist' | 'album'; id: string }
  | { kind: 'season'; id: string; season: number; episode?: number }
  | { kind: 'episode'; id: string; episodeId: string }

// The one shape of every link to a screen that several tabs open; pushing one keeps the tab the person is in.
export const routes = {
  movie: (id: string): Href => ({ pathname: '/movies/[id]', params: { id } }),
  series: (id: string): Href => ({ pathname: '/tv/[id]', params: { id } }),
  season: (seriesId: string, season: number): Href => ({ pathname: '/tv/[id]/season/[season]', params: { id: seriesId, season: String(season) } }),
  episode: (seriesId: string, episodeId: string): Href => ({ pathname: '/tv/[id]/episode/[episodeId]', params: { id: seriesId, episodeId } }),
  artist: (id: string): Href => ({ pathname: '/music/artists/[id]', params: { id } }),
  album: (id: string): Href => ({ pathname: '/music/albums/[id]', params: { id } }),
  albums: '/music/albums' as Href,
  artists: '/music/artists' as Href,
  favourites: '/music/favourites' as Href,
  explore: '/explore' as Href,
  exploreTitle: (type: 'movie' | 'tv', tmdbId: number | string): Href => ({ pathname: '/explore/[type]/[tmdbId]', params: { type, tmdbId: String(tmdbId) } }),
  activity: '/activity' as Href,
  calendar: '/calendar' as Href,
  requests: '/requests' as Href,
  request: (id: string, options?: { decline?: boolean }): Href => ({ pathname: '/requests/[id]', params: { id, ...(options?.decline ? { decline: '1' } : {}) } }),
  downloads: '/downloads' as Href,
  downloadsPolicy: '/downloads/policy' as Href,
  // Sheets over the tabs; nothing from outside the app opens them.
  account: '/account' as Href,
  nowPlaying: '/now-playing' as Href,
  queue: '/now-playing/queue' as Href,
  // releases opens the sheet searching for a release already.
  manage: (target: ManageTarget, options?: { releases?: boolean }): Href => ({
    pathname: '/manage',
    params: { ...Object.fromEntries(Object.entries(target).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]]))), ...(options?.releases ? { releases: '1' } : {}) },
  }),
}

// Opens the linked title's release picker directly, narrowing TV to the linked season (and single episode when unambiguous).
export function jobReleasesHref({ mediaType, libraryId: id, episodes = [] }: Pick<JobLink, 'mediaType' | 'libraryId' | 'episodes'>): Href {
  const releases = { releases: true }
  if (mediaType !== 'tv') return routes.manage({ kind: mediaType === 'movie' ? 'movie' : 'album', id }, releases)
  const seasons = [...new Set(episodes.map((episode) => episode.season))]
  if (seasons.length !== 1) return routes.manage({ kind: 'series', id }, releases)
  return routes.manage({ kind: 'season', id, season: seasons[0], episode: episodes.length === 1 ? episodes[0].episode : undefined }, releases)
}

// A card from Explore opens its library page when already owned, else its Explore title page.
export const exploreCardHref = (card: { libraryId?: string; mediaType: 'movie' | 'tv'; tmdbId: number }): Href =>
  card.libraryId ? (card.mediaType === 'movie' ? routes.movie(card.libraryId) : routes.series(card.libraryId)) : routes.exploreTitle(card.mediaType, card.tmdbId)
