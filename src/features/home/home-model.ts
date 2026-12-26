import type { Href } from 'expo-router'

import type { JellyfinItem, JellyfinRows } from '@/api/home'
import type { Album } from '@/api/music'
import type { Movie } from '@/api/movies'
import type { Series } from '@/api/tv'
import type { MediaKind } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { bestFile } from '@/ui/title-status'

// Something to go on with: a paused or next film or episode, or an album last played.
export type Resumable = { key: string } & ({ item: JellyfinItem; paused: boolean; album?: undefined } | { album: Album; item?: undefined })

// Something that lately arrived and can be played.
export type Arrival = { key: string; title: string; note: string; poster: string | null; kind: MediaKind; href: Href; imdbId?: string }

const shown = 14

// Takes one from each list in turn, so films and music share a row without either pushing the other off the screen.
export function interleave<T>(first: T[], second: T[]) {
  return Array.from({ length: Math.max(first.length, second.length) }).flatMap((_, index) => [...first.slice(index, index + 1), ...second.slice(index, index + 1)])
}

// Everything the person can go on with: what they paused, then what comes next, with the albums they last played in between.
export function resumables({ continueWatching = [], nextUp = [] }: Partial<JellyfinRows>, albums: Album[]): Resumable[] {
  const seen = new Set(continueWatching.map((item) => item.id))
  const watching: Resumable[] = [
    ...continueWatching.map((item) => ({ key: `watch:${item.id}`, item, paused: true })),
    ...nextUp.filter((item) => !seen.has(item.id)).map((item) => ({ key: `watch:${item.id}`, item, paused: false })),
  ]
  return interleave(
    watching,
    albums.map((album) => ({ key: `album:${album.id}`, album })),
  )
}

const time = (iso: string | undefined) => Date.parse(iso ?? '') || 0

// Movies, series and albums with something to play, newest first. A movie counts from its file, since one can wait for months.
export function arrivals(movies: Movie[] = [], series: Series[] = [], albums: { album: Album; at: number }[] = [], cover: (album: Album) => string | null): Arrival[] {
  const year = (value: number, fallback: string) => (value > 0 ? String(value) : fallback)
  return [
    ...movies.flatMap((movie) => {
      const file = bestFile(movie.files)
      if (!file) return []
      const { title, poster, imdbId } = movie.metadata
      return [{ key: `movie:${movie.id}`, title: title || 'Untitled', note: year(movie.metadata.year, 'Movie'), poster, kind: 'movie' as const, href: routes.movie(movie.id), imdbId, at: time(file.importedAt) || time(movie.addedAt) }]
    }),
    ...series
      .filter((show) => show.downloaded > 0)
      .map((show) => ({ key: `tv:${show.id}`, title: show.metadata.title || 'Untitled', note: year(show.metadata.year, 'Series'), poster: show.metadata.poster, kind: 'tv' as const, href: routes.series(show.id), imdbId: show.metadata.imdbId, at: time(show.addedAt) })),
    ...albums.map(({ album, at }) => ({ key: `album:${album.id}`, title: album.title, note: album.artistName, poster: cover(album), kind: 'music' as const, href: routes.album(album.id), at })),
  ]
    .sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))
    .slice(0, shown)
    .map(({ at: _, ...arrival }) => arrival)
}
