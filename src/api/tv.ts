import type { ApiClient } from '@/api/client'
import { list, withFailures, type HistoryEntry, type MediaFile, type Release, type Title } from '@/api/movies'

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
  // Wanted episodes without a file, including monitored specials.
  wantedMissing?: number
  // All aired regular episodes without a file, even unmonitored ones.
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

const withEpisodes = (series: Series) => ({ ...series, episodes: list(series.episodes) })

export const getSeries = async (client: ApiClient, id: string, signal?: AbortSignal) => withEpisodes(await client.get<Series>(path(id), { signal }))

export const searchTvReleases = (client: ApiClient, id: string, target: Target) => withFailures((onHeaders) => client.post<Release[] | null>(path(id, '/search'), target, { onHeaders }))

export const grabTvRelease = (client: ApiClient, id: string, target: Target, release: Release) =>
  client.post<unknown>(path(id, '/grab'), { ...target, releaseId: release.id, override: !release.decision.allowed })

export const seriesHistory = async (client: ApiClient, id: string, signal?: AbortSignal) => list(await client.get<HistoryEntry[] | null>(path(id, '/history'), { signal }))

export const removeSeries = (client: ApiClient, id: string, deleteFiles: boolean) => client.delete<unknown>(path(id), { query: { deleteFiles } })

// Erases one file with its subtitles and stops monitoring every episode it held; needs erasesFiles.
export const deleteEpisodeFile = async (client: ApiClient, seriesId: string, { rootId, path: file }: MediaFile) =>
  withEpisodes(await client.delete<Series>(path(seriesId, '/file'), { query: { rootId, path: file } }))
