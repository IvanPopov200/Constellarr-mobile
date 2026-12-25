import type { Href } from 'expo-router'

import type { JobLink } from '@/api/downloads'

type ReleaseOptions = { releases?: boolean }
type SeasonOptions = ReleaseOptions & { episode?: number }

const withReleases = <T extends Record<string, string>>(params: T, options?: ReleaseOptions) =>
  options?.releases ? { ...params, releases: '1' } : params

// The one shape of every link to a screen that several tabs open; pushing one keeps the tab the person is in.
export const routes = {
  movie: (id: string, options?: ReleaseOptions): Href => ({ pathname: '/movies/[id]', params: withReleases({ id }, options) }),
  series: (id: string, options?: ReleaseOptions): Href => ({ pathname: '/tv/[id]', params: withReleases({ id }, options) }),
  season: (seriesId: string, season: number, options?: SeasonOptions): Href => ({
    pathname: '/tv/[id]/season/[season]',
    params: {
      ...withReleases({ id: seriesId, season: String(season) }, options),
      ...(options?.episode && options.episode > 0 ? { episode: String(options.episode) } : {}),
    },
  }),
  episode: (seriesId: string, episodeId: string, options?: ReleaseOptions): Href => ({ pathname: '/tv/[id]/episode/[episodeId]', params: withReleases({ id: seriesId, episodeId }, options) }),
  artist: (id: string): Href => ({ pathname: '/music/artists/[id]', params: { id } }),
  album: (id: string, options?: ReleaseOptions): Href => ({ pathname: '/music/albums/[id]', params: withReleases({ id }, options) }),
  explore: '/explore' as Href,
  exploreTitle: (type: 'movie' | 'tv', tmdbId: number | string): Href => ({ pathname: '/explore/[type]/[tmdbId]', params: { type, tmdbId: String(tmdbId) } }),
  calendar: '/calendar' as Href,
  requests: '/requests' as Href,
  request: (id: string): Href => ({ pathname: '/requests/[id]', params: { id } }),
  downloadsPolicy: '/downloads/policy' as Href,
  // Music's sheet over the tabs; nothing from outside the app opens it.
  nowPlaying: '/now-playing' as Href,
  queue: '/now-playing/queue' as Href,
}

// Opens the linked title's release picker directly, narrowing TV to the linked season (and single episode when unambiguous).
export function jobReleasesHref(link: Pick<JobLink, 'mediaType' | 'libraryId' | 'episodes'>): Href {
  if (link.mediaType === 'movie') return routes.movie(link.libraryId, { releases: true })
  if (link.mediaType === 'music') return routes.album(link.libraryId, { releases: true })
  const episodes = link.episodes ?? []
  const seasons = [...new Set(episodes.map((ep) => ep.season))]
  if (seasons.length === 1) {
    return routes.season(link.libraryId, seasons[0], { releases: true, ...(episodes.length === 1 ? { episode: episodes[0].episode } : {}) })
  }
  return routes.series(link.libraryId, { releases: true })
}

// A card from Explore opens its library page when already owned, else its Explore title page.
export const exploreCardHref = (card: { libraryId?: string; mediaType: 'movie' | 'tv'; tmdbId: number }): Href =>
  card.libraryId ? (card.mediaType === 'movie' ? routes.movie(card.libraryId) : routes.series(card.libraryId)) : routes.exploreTitle(card.mediaType, card.tmdbId)
