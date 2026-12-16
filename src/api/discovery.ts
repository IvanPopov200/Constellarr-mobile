import type { ApiClient } from '@/api/client'
import type { Title } from '@/api/movies'
import type { RequestStatus } from '@/api/requests'

export type TitleType = 'movie' | 'tv'

// What the account may do here, as the server computed it for this response.
export type Permissions = { approve: boolean; requestsWrite: boolean; libraryWrite: boolean }

export type ExploreCard = {
  mediaType: TitleType
  tmdbId: number
  imdbId?: string
  title: string
  year?: number
  overview: string
  poster: string
  backdrop: string
  // TMDB's vote average, 0–10.
  rating: number
  genres?: string[]
  libraryId?: string
  // The library's own status word: available, missing, wanted, downloading, importing, failed, cutoff-unmet, unmonitored, …
  libraryStatus?: string
  // Percent 0–100 while a movie downloads.
  progress?: number
  // The caller's latest request, including declined requests.
  requestId?: string
  requestStatus?: RequestStatus
  requestNote?: string
  requestSeasons?: number[]
}

export type ExploreRow = { id: string; title: string; cards: ExploreCard[] }

export type Explore = { rows: ExploreRow[]; region: string; permissions: Permissions }

export type TitlePerson = { id: number; name: string; role: string; photo: string }

// A title page: the server-owned card with library and request state, and what TMDB adds (artwork, tagline, people).
export type TitleView = {
  tmdbId: number
  card: ExploreCard
  metadata?: Title
  seasons: { number: number; name: string }[]
  tagline: string
  logo: string
  backdrop: string
  studio: string
  keywords: string[]
  trailers: { key: string; name: string; type: string }[]
  people: TitlePerson[]
  permissions: Permissions
}

// The device's region (en-GB → GB) so popular and upcoming lists match where the person is; the server falls back to US.
// Only subtags before the first singleton count, so en-u-ca-gregory has no region rather than CA.
export function deviceRegion(locale = Intl.DateTimeFormat().resolvedOptions().locale) {
  const tags = locale.split(/[-_]/).slice(1)
  const end = tags.findIndex((tag) => tag.length === 1)
  return tags.slice(0, end < 0 ? undefined : end).find((tag) => /^[A-Za-z]{2}$/.test(tag))?.toUpperCase()
}

const list = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

export const getExplore = async (client: ApiClient, region?: string, signal?: AbortSignal) => {
  const explore = await client.get<Explore>('/explore', { query: { region }, signal })
  return { ...explore, rows: list(explore.rows).map((row) => ({ ...row, cards: list(row.cards) })) }
}

// A title by TMDB ID (Explore and related rails) or IMDb ID (search hits, requests), with its card as the server sees it now.
export const getTitle = async (client: ApiClient, type: TitleType, id: { tmdb: number } | { imdb: string }, signal?: AbortSignal) => {
  const view = await client.get<TitleView>('/explore/title', { query: { type, ...id }, signal })
  return { ...view, seasons: list(view.seasons), people: list(view.people), trailers: list(view.trailers), keywords: list(view.keywords) }
}

export const getTitleRows = async (client: ApiClient, type: TitleType, tmdbId: number, signal?: AbortSignal) =>
  list(await client.get<ExploreRow[] | null>('/explore/title/rows', { query: { type, tmdb: tmdbId }, signal })).map((row) => ({ ...row, cards: list(row.cards) }))

export const searchTitles = async (client: ApiClient, type: TitleType | 'all', q: string, signal?: AbortSignal) =>
  list((await client.get<{ cards: ExploreCard[] }>('/explore/search', { query: { q: q.trim(), type: type === 'all' ? undefined : type }, signal })).cards)

// Omit seasons for the whole series, including future seasons. An explicit empty selection is invalid.
export const requestTitle = (client: ApiClient, type: TitleType, tmdbId: number, seasons?: number[]) =>
  client.post<ExploreCard>('/explore', { mediaType: type, tmdbId, action: 'request', seasons })
