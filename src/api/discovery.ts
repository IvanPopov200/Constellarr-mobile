import type { ApiClient } from '@/api/client'
import type { RequestStatus } from '@/api/requests'

// Explore, its title pages, title search, and adding a title to the library.
// Mirrors backend/internal/discovery/explore.go and title.go, and the add inputs in movies/types.go and tv/types.go.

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
  libraryId?: string
  // The library's own status word: available, missing, wanted, downloading, importing, failed, cutoff-unmet, unmonitored, …
  libraryStatus?: string
  // Percent 0–100 while a movie downloads.
  progress?: number
  // Only the caller's own active request (pending, approving, or approved).
  requestId?: string
  requestStatus?: RequestStatus
}

export type ExploreRow = { id: string; title: string; cards: ExploreCard[] }

export type Explore = { rows: ExploreRow[]; region: string; permissions: Permissions }

export type TitlePerson = { id: number; name: string; role: string; photo: string }

// A title page: the server-owned card with library and request state, and what TMDB adds (artwork, tagline, people).
export type TitleView = {
  tmdbId: number
  card: ExploreCard
  tagline: string
  logo: string
  backdrop: string
  studio: string
  keywords: string[]
  trailers: { key: string; name: string; type: string }[]
  people: TitlePerson[]
  permissions: Permissions
}

// A metadata search hit (movies/discover, tv/discover): keyed by IMDb ID, with no TMDB ID or library state.
export type SearchTitle = {
  imdbId: string
  title: string
  year: number
  type: string
  totalSeasons?: number
  runtime: number
  rating: number | null
  poster: string
  plot: string
}

export type QualityProfile = { id: string; name: string }
export type RootFolder = { id: string; path: string }
export type AddOptions = { profiles: QualityProfile[]; roots: RootFolder[] }

// Every episode monitoring mode the server keeps (tv/store.go); adding offers the first three.
export type SeriesMonitor = 'all' | 'future' | 'none' | 'missing' | 'existing' | 'first' | 'latest'

// What the person chose on the title page; an empty profile or root lets the server pick its first one.
export type AddChoice = { profileId: string; rootId: string; search: boolean } & ({ mediaType: 'movie'; monitored: boolean } | { mediaType: 'tv'; monitor: SeriesMonitor })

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
  return { ...view, people: list(view.people), trailers: list(view.trailers), keywords: list(view.keywords) }
}

export const getTitleRows = async (client: ApiClient, type: TitleType, tmdbId: number, signal?: AbortSignal) =>
  list(await client.get<ExploreRow[] | null>('/explore/title/rows', { query: { type, tmdb: tmdbId }, signal })).map((row) => ({ ...row, cards: list(row.cards) }))

export const searchTitles = async (client: ApiClient, type: TitleType, q: string, signal?: AbortSignal) =>
  list(await client.get<SearchTitle[] | null>(type === 'movie' ? '/movies/discover' : '/tv/discover', { query: { q: q.trim() }, signal }))

// The server resolves the IMDb ID from TMDB and files the request as the caller; the card comes back with requestId set.
export const requestTitle = (client: ApiClient, type: TitleType, tmdbId: number) => client.post<ExploreCard>('/explore', { mediaType: type, tmdbId, action: 'request' })

// Profiles and root folders sit behind settings.read; without it both lists are empty and the server's defaults apply.
export async function getAddOptions(client: ApiClient, type: TitleType, signal?: AbortSignal): Promise<AddOptions> {
  const [profiles, config] = await Promise.all([
    client.get<QualityProfile[] | null>('/movie-profiles', { signal }).catch(() => null),
    client.get<{ rootFolders: RootFolder[] | null }>(type === 'movie' ? '/movie-config' : '/tv-config', { signal }).catch(() => null),
  ])
  return { profiles: list(profiles).map(({ id, name }) => ({ id, name })), roots: list(config?.rootFolders).map(({ id, path }) => ({ id, path })) }
}

// POST /movies or /tv. A movie added without search stays monitored but waits for someone to choose a release;
// a monitored series is searched by the server's automation whatever the client asks (Constellarr-backlog#32).
export function addPayload(card: Pick<ExploreCard, 'mediaType' | 'title' | 'year' | 'poster'> & { imdbId: string }, choice: AddChoice) {
  const metadata = { imdbId: card.imdbId, title: card.title, year: card.year ?? 0, type: card.mediaType === 'movie' ? 'movie' : 'series', poster: card.poster }
  const common = { imdbId: card.imdbId, metadata, profileId: choice.profileId, rootId: choice.rootId }
  if (choice.mediaType === 'movie') {
    const monitored = choice.monitored || choice.search
    return { ...common, monitored, autoDownload: monitored && choice.search }
  }
  return { ...common, monitored: choice.monitor !== 'none', monitorMode: choice.monitor }
}

// Resolves to the library ID of the movie or series, new or already there.
export const addTitle = async (client: ApiClient, card: Parameters<typeof addPayload>[0], choice: AddChoice) =>
  (await client.post<{ id: string }>(card.mediaType === 'movie' ? '/movies' : '/tv', addPayload(card, choice))).id
