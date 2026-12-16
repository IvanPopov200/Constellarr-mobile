import type { Href } from 'expo-router'

// The one shape of every link to a screen that several tabs open; pushing one keeps the tab the person is in.
export const routes = {
  movie: (id: string): Href => ({ pathname: '/movies/[id]', params: { id } }),
  series: (id: string): Href => ({ pathname: '/tv/[id]', params: { id } }),
  season: (seriesId: string, season: number): Href => ({ pathname: '/tv/[id]/season/[season]', params: { id: seriesId, season: String(season) } }),
  episode: (seriesId: string, episodeId: string): Href => ({ pathname: '/tv/[id]/episode/[episodeId]', params: { id: seriesId, episodeId } }),
  artist: (id: string): Href => ({ pathname: '/music/artists/[id]', params: { id } }),
  album: (id: string): Href => ({ pathname: '/music/albums/[id]', params: { id } }),
  explore: '/explore' as Href,
  exploreTitle: (type: 'movie' | 'tv', tmdbId: number): Href => ({ pathname: '/explore/[type]/[tmdbId]', params: { type, tmdbId: String(tmdbId) } }),
  seriesRequest: (imdb: string): Href => ({ pathname: '/explore/[type]/[tmdbId]', params: { type: 'tv', tmdbId: imdb } }),
  calendar: '/calendar' as Href,
  requests: '/requests' as Href,
  request: (id: string): Href => ({ pathname: '/requests/[id]', params: { id } }),
}

// A card from Explore opens its library page when already owned, else its Explore title page.
export const exploreCardHref = (card: { libraryId?: string; mediaType: 'movie' | 'tv'; tmdbId: number }): Href =>
  card.libraryId ? (card.mediaType === 'movie' ? routes.movie(card.libraryId) : routes.series(card.libraryId)) : routes.exploreTitle(card.mediaType, card.tmdbId)
