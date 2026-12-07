import type { ApiClient } from '@/api/client'
import type { Job } from '@/api/downloads'
import { withFailures, withIndexerFailures, type IndexerFailure } from '@/api/movies'

// Mirrors backend/internal/music/types.go and frontend/src/lib/music-api.ts.

export type TrackFile = {
  rootId: string
  path: string
  size: number
  format: string
  bitrateKbps: number
  lossless: boolean
  score: number
  importedAt: string
  missing?: boolean
}

export type Track = {
  id: string
  musicBrainzId: string
  disc: number
  number: number
  title: string
  artist: string
  durationMs: number
  file?: TrackFile
  missing?: boolean
}

export type AlbumFile = TrackFile & { disc: number; number: number; trackTitle: string }

export type Album = {
  id: string
  artistId: string
  artistName: string
  musicBrainzId: string
  title: string
  year: number
  releaseDate: string
  type: string
  monitored: boolean
  profileId: string
  rootId: string
  tracks: Track[] | null
  files: AlbumFile[] | null
  format: string
  score: number
  size: number
  coverPath: string
  // available, wanted, cutoff-unmet, downloading, paused, cancelled, failed, or unmonitored.
  status: string
  error: string
  addedAt: string
  updatedAt: string
  lastSearchAt: string | null
}

export type MonitorOption = 'all' | 'future' | 'missing' | 'none'

export type Artist = {
  id: string
  musicBrainzId: string
  name: string
  sortName: string
  disambiguation: string
  country: string
  type: string
  monitored: boolean
  monitorOption: string
  profileId: string
  rootId: string
  albums?: Album[] | null
  status: string
  error: string
  addedAt: string
  updatedAt: string
  lastSearchAt: string | null
  lastRefreshAt: string | null
}

export type ReleaseDecision = {
  format: string
  bitrateKbps: number
  lossless: boolean
  media: string
  score: number
  rank: number
  allowed: boolean
  upgrade: boolean
  reasons: string[] | null
  // False when the server refuses the release even with override.
  overridable: boolean
}

export type MusicRelease = {
  id: string
  protocol?: string
  source?: string
  seeders?: number
  title: string
  size: number
  published: string
  artist: string
  album: string
  year: number
  decision: ReleaseDecision
  error?: string
}

export type MusicAutoSearchResult = {
  grabbed: MusicRelease | null
  job?: Job
  considered: number
  reason?: string
  failures: IndexerFailure[]
}

const artistPath = (id: string, suffix = '') => `/music/artists/${encodeURIComponent(id)}${suffix}`
const albumPath = (id: string, suffix = '') => `/music/albums/${encodeURIComponent(id)}${suffix}`

// Go nil slices arrive as null; every list the app reads is an array.
const albumLists = (album: Album): Album => ({ ...album, tracks: album.tracks ?? [], files: album.files ?? [] })
const artistLists = (artist: Artist): Artist => ({ ...artist, albums: (artist.albums ?? []).map(albumLists) })

// Every artist with its albums, statuses included; the library needs nothing else.
export const artists = async (client: ApiClient, signal?: AbortSignal) => ((await client.get<Artist[] | null>('/music/artists', { signal })) ?? []).map(artistLists)

export const artist = async (client: ApiClient, id: string, signal?: AbortSignal) => artistLists(await client.get<Artist>(artistPath(id), { signal }))

export const album = async (client: ApiClient, id: string, signal?: AbortSignal) => albumLists(await client.get<Album>(albumPath(id), { signal }))

// 'all' also monitors the artist's existing albums and 'missing' those without files; 'none' stops following new releases.
export const monitorArtist = (client: ApiClient, id: string, option: MonitorOption) => client.post<Artist>(artistPath(id, '/monitor'), { monitored: option !== 'none', monitorOption: option })

export const refreshArtist = (client: ApiClient, id: string) => client.post<Artist>(artistPath(id, '/refresh'))

// No profileId, so the album keeps whichever profile it has on the server.
export const monitorAlbum = (client: ApiClient, id: string, monitored: boolean) => client.post<Album>(albumPath(id, '/monitor'), { monitored })

export const refreshAlbum = (client: ApiClient, id: string) => client.post<Album>(albumPath(id, '/refresh'))

// Scored candidates from every audio indexer, best first, each with the quality profile's decision.
export const searchAlbum = (client: ApiClient, id: string, signal?: AbortSignal) => withFailures((onHeaders) => client.post<MusicRelease[] | null>(albumPath(id, '/search'), undefined, { signal, onHeaders }))

// Searches once and grabs the release scheduled searches would pick, or explains why none was started.
export async function searchAlbumAutomatically(client: ApiClient, id: string, signal?: AbortSignal): Promise<MusicAutoSearchResult> {
  const result = await withIndexerFailures((onHeaders) =>
    client.post<Omit<MusicAutoSearchResult, 'failures'>>(albumPath(id, '/search/automatic'), undefined, { signal, onHeaders }),
  )
  return { ...result, grabbed: result.grabbed ?? null }
}

// The server searches again and refuses a release that no longer appears; override takes one the profile rejected.
export const grabRelease = (client: ApiClient, albumId: string, releaseId: string, override = false) => client.post<{ id: string }>(albumPath(albumId, '/grab'), { releaseId, override })

// The imported cover, else the Cover Art Archive image; an album without either has no artwork to ask for.
export const coverPath = (album: Pick<Album, 'id' | 'musicBrainzId' | 'coverPath'>) => (album.musicBrainzId || album.coverPath ? `/api/v1${albumPath(album.id, '/cover')}` : null)
