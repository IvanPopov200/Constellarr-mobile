import type { ApiClient } from '@/api/client'
import type { Job } from '@/api/downloads'
import { list, withFailures, withIndexerFailures, type AutoSearchResult, type HistoryEntry, type MediaFile, type Release, type Title } from '@/api/movies'

// Mirrors backend/internal/tv/types.go and frontend/src/lib/tv-api.ts.

export type Series = {
  id: string
  metadata: Title
  monitored: boolean
  monitorMode: string
  // Automation searches for monitored episodes and grabs them; reads from older servers omit it, which means true.
  autoDownload?: boolean
  profileId: string
  rootId: string
  tags: string[] | null
  addedAt: string
  updatedAt: string
  lastRefreshAt: string | null
  error: string
  // Only the detail carries episodes.
  episodes?: Episode[] | null
  status: string
  downloaded: number
  total: number
  // Episodes still missing a file or wanting an upgrade.
  wanted: number
  // Aired, monitored episodes without a file, once the server sends it apart from wanted.
  missing?: number
}

export type Episode = {
  id: string
  seriesId: string
  imdbId: string
  title: string
  season: number
  number: number
  airDate: string
  rating: number | null
  manual?: boolean
  monitored: boolean
  files: MediaFile[] | null
  lastSearchAt: string | null
  error: string
  // available, cutoff-unmet, wanted (aired, no file), missing (not aired), unmonitored, downloading, importing, paused, cancelled, failed, import-failed
  status: string
}

// season -1 is the whole series, 0 the specials; episode 0 is the whole season.
export type Target = { season: number; episode: number }

const path = (id: string, suffix = '') => `/tv/${encodeURIComponent(id)}${suffix}`

export const listSeries = async (client: ApiClient, signal?: AbortSignal) => list(await client.get<Series[] | null>('/tv', { signal }))

export const getSeries = async (client: ApiClient, id: string, signal?: AbortSignal) => {
  const series = await client.get<Series>(path(id), { signal })
  return { ...series, episodes: list(series.episodes) }
}

// Bulk edits only the fields it is given, so another client's profile or tags survive.
export const setSeriesMonitored = async (client: ApiClient, id: string, monitored: boolean) => (await client.post<Series[]>('/tv/bulk', { ids: [id], monitored }))[0]

// Either one season or a list of episodes.
export const monitorEpisodes = (client: ApiClient, seriesId: string, input: { season: number } | { episodeIds: string[] }, monitored: boolean) =>
  client.post<Series>(path(seriesId, '/monitor'), { ...input, monitored })

export const refreshSeries = (client: ApiClient, id: string) => client.post<Series>(path(id, '/refresh'))

// deleteFiles moves every episode file into the library folder's .recycle folder.
export const deleteSeries = (client: ApiClient, id: string, deleteFiles: boolean) => client.delete<{ ok: boolean }>(path(id), { query: { deleteFiles } })

export const searchTvReleases = (client: ApiClient, id: string, target: Target) => withFailures((onHeaders) => client.post<Release[] | null>(path(id, '/search'), target, { onHeaders }))

// Searches once for a series, season, or episode and grabs releases for its needed episodes.
export async function autoSearchTv(client: ApiClient, id: string, target: Target, signal?: AbortSignal): Promise<AutoSearchResult> {
  const result = await withIndexerFailures((onHeaders) =>
    client.post<Omit<AutoSearchResult, 'failures' | 'jobs'> & { jobs: Job[] | null }>(path(id, '/search/auto'), target, { signal, onHeaders }),
  )
  return { ...result, jobs: list(result.jobs) }
}

export const grabTvRelease = (client: ApiClient, id: string, target: Target, release: Release) =>
  client.post<unknown>(path(id, '/grab'), { ...target, releaseId: release.id, override: !release.decision.allowed })

export const seriesHistory = async (client: ApiClient, id: string, signal?: AbortSignal) => list(await client.get<HistoryEntry[] | null>(path(id, '/history'), { signal }))
