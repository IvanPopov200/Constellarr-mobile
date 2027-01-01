import type { ApiClient } from '@/api/client'
import { setupFailed } from '@/api/jellyfin'
import { withFailures } from '@/api/movies'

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

const artistPath = (id: string, suffix = '') => `/music/artists/${encodeURIComponent(id)}${suffix}`
const albumPath = (id: string, suffix = '') => `/music/albums/${encodeURIComponent(id)}${suffix}`

// Go nil slices arrive as null; every list the app reads is an array.
const albumLists = (album: Album): Album => ({ ...album, tracks: album.tracks ?? [], files: album.files ?? [] })
const artistLists = (artist: Artist): Artist => ({ ...artist, albums: (artist.albums ?? []).map(albumLists) })

// Every artist with its albums, statuses included; the library needs nothing else.
export const artists = async (client: ApiClient, signal?: AbortSignal) => ((await client.get<Artist[] | null>('/music/artists', { signal })) ?? []).map(artistLists)

export const artist = async (client: ApiClient, id: string, signal?: AbortSignal) => artistLists(await client.get<Artist>(artistPath(id), { signal }))

export const album = async (client: ApiClient, id: string, signal?: AbortSignal) => albumLists(await client.get<Album>(albumPath(id), { signal }))

// Scored candidates from every audio indexer, best first, each with the quality profile's decision.
export const searchAlbum = (client: ApiClient, id: string, signal?: AbortSignal) => withFailures((onHeaders) => client.post<MusicRelease[] | null>(albumPath(id, '/search'), undefined, { signal, onHeaders }))

// The server searches again and refuses a release that no longer appears; override takes one the profile rejected.
export const grabRelease = (client: ApiClient, albumId: string, releaseId: string, override = false) => client.post<{ id: string }>(albumPath(albumId, '/grab'), { releaseId, override })

export const removeArtist = (client: ApiClient, id: string, deleteFiles: boolean) => client.delete<unknown>(artistPath(id), { query: { deleteFiles } })

export const removeAlbum = (client: ApiClient, id: string, deleteFiles: boolean) => client.delete<unknown>(albumPath(id), { query: { deleteFiles } })

// The imported cover, else the Cover Art Archive image; an album without either has no artwork to ask for.
export const coverPath = (album: Pick<Album, 'id' | 'musicBrainzId' | 'coverPath'>) => (album.musicBrainzId || album.coverPath ? `/api/v1${albumPath(album.id, '/cover')}` : null)

// The Jellyfin item behind each file Jellyfin has; path matches the album's files and trackId its tracks, when it has a tracklist.
export type PlaybackTrack = { trackId?: string; path: string; disc: number; number: number; itemId: string }
export type AlbumPlayback = { albumId: string; itemId: string; tracks: PlaybackTrack[] }

const playbackLists = (playback: AlbumPlayback): AlbumPlayback => ({ ...playback, tracks: playback.tracks ?? [] })

// Jellyfin takes about a minute to add a new album; Play is off on a server without these routes (musicSupported).
const soon = ' Press Play again in a minute.'

export const albumPlayback = (client: ApiClient, id: string, signal?: AbortSignal) =>
  client.get<AlbumPlayback>(albumPath(id, '/playback'), { signal }).then(playbackLists, setupFailed('item', `Jellyfin is still adding this album.${soon}`))

export const artistPlayback = (client: ApiClient, id: string, signal?: AbortSignal) =>
  client
    .get<{ albums: AlbumPlayback[] | null }>(artistPath(id, '/playback'), { signal })
    .then(({ albums }) => (albums ?? []).map(playbackLists), setupFailed('item', `Jellyfin is still adding this artist’s albums.${soon}`))

// A Constellarr album and the Jellyfin album that holds it.
export type HeldAlbum = { albumId: string; artistId: string; itemId: string }

// Every playable album, for playing favourites and the whole library.
export const musicPlayback = async (client: ApiClient, signal?: AbortSignal) =>
  (await client.get<{ albums: HeldAlbum[] | null }>('/music/playback', { signal }).catch(setupFailed('item', `Jellyfin is still adding the music library.${soon}`))).albums ?? []
