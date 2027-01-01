import { ApiError, type ApiClient } from '@/api/client'

// Mirrors backend/internal/movies and metadata types and frontend/src/lib/movies-api.ts.

export type Title = {
  imdbId: string
  title: string
  year: number
  type: string
  // "2026-12-08" or OMDb's "08 Dec 2026".
  released: string
  rating: number | null
  votes: number
  // Minutes, as the metadata provider gives it.
  runtime: number
  directors: string[] | null
  cast: string[] | null
  genres: string[] | null
  languages: string[] | null
  countries: string[] | null
  certification: string
  poster: string
  plot: string
  totalSeasons?: number
  ratings?: { source: string; value: string }[] | null
}

export type MediaFile = {
  rootId: string
  path: string
  size: number
  quality: string
  score: number
  importedAt: string
  // The catalog lists it but it is not on disk.
  missing?: boolean
}

export type Movie = {
  id: string
  metadata: Title
  monitored: boolean
  autoDownload: boolean
  profileId: string
  rootId: string
  tags: string[] | null
  collection: string
  files: MediaFile[] | null
  // available, cutoff-unmet, wanted, missing (not yet available), unmonitored, downloading, importing, paused, cancelled, failed, import-failed
  status: string
  addedAt: string
  updatedAt: string
  lastSearchAt: string | null
  error: string
  jobId?: string
  jobProtocol?: 'torrent' | 'usenet'
  // Percent of the running transfer; absent while queued or processing.
  progress?: number
}

export type HistoryEntry = { id: number; type: string; message: string; createdAt: string; episodeId?: string }

export type ReleaseDecision = {
  details: { quality: string; resolution: number; source: string; codec: string; audio: string; hdr: string; language: string; group: string; edition: string; proper: boolean }
  score: number
  rank: number
  allowed: boolean
  upgrade: boolean
  reasons: string[] | null
}

export type Release = {
  id: string
  title: string
  size: number
  published: string
  protocol?: 'usenet' | 'torrent'
  source?: string
  seeders?: number
  decision: ReleaseDecision
  // False when the server refuses it even with override; TV and music send it, movies not yet.
  overridable?: boolean
  pack?: boolean
  episodeIds?: string[]
}

// Go nil slices arrive as null.
export const list = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

// An indexer that failed or was skipped during a search; until is set while it is skipped.
export type IndexerFailure = { indexer: string; error: string; until?: string }

export type SearchResults<T> = { releases: T[]; failures: IndexerFailure[] }

// Searches name failed indexers in X-Indexer-Failures, URL-encoded JSON; an absent or unreadable header loses only the warning.
export function indexerFailures(header: string | null): IndexerFailure[] {
  try {
    return list(header === null ? null : (JSON.parse(decodeURIComponent(header)) as IndexerFailure[]))
  } catch {
    return []
  }
}

// Reads failed or skipped indexers carried on a non-2xx search error response.
export const errorIndexerFailures = (error: unknown): IndexerFailure[] =>
  error instanceof ApiError ? indexerFailures(error.headers?.get('X-Indexer-Failures') ?? null) : []

// Runs a release search and keeps its indexer failures, so a timed-out indexer is not mistaken for an empty search.
export async function withFailures<T>(search: (onHeaders: (headers: Headers) => void) => Promise<T[] | null>): Promise<SearchResults<T>> {
  let failures: IndexerFailure[] = []
  const releases = list(await search((headers) => (failures = indexerFailures(headers.get('X-Indexer-Failures')))))
  return { releases, failures }
}

const path = (id: string, suffix = '') => `/movies/${encodeURIComponent(id)}${suffix}`

export const listMovies = async (client: ApiClient, signal?: AbortSignal) => list(await client.get<Movie[] | null>('/movies', { signal }))

export const getMovie = (client: ApiClient, id: string, signal?: AbortSignal) => client.get<Movie>(path(id), { signal })

export const searchMovieReleases = (client: ApiClient, id: string) => withFailures((onHeaders) => client.post<Release[] | null>(path(id, '/search'), undefined, { onHeaders }))

// A release the profile rejects needs override, which the person confirmed.
export const grabMovieRelease = (client: ApiClient, id: string, release: Release) => client.post<unknown>(path(id, '/grab'), { releaseId: release.id, override: !release.decision.allowed })

export const movieHistory = async (client: ApiClient, id: string, signal?: AbortSignal) => list(await client.get<HistoryEntry[] | null>(path(id, '/history'), { signal }))

// Without deleteFiles the files stay on disk. Servers before v0.1.0-alpha.20 recycle them instead of erasing them (erasesFiles).
export const removeMovie = (client: ApiClient, id: string, deleteFiles: boolean) => client.delete<unknown>(path(id), { query: { deleteFiles } })

// Erases one file with its subtitles and stops monitoring the movie, which the server answers with; needs erasesFiles.
export const deleteMovieFile = (client: ApiClient, id: string, { rootId, path: file }: MediaFile) => client.delete<Movie>(path(id, '/file'), { query: { rootId, path: file } })
