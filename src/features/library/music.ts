import { audioFormat, type FavouriteItem } from '@/api/jellyfin'
import { coverPath, type Album, type AlbumPlayback, type Artist, type HeldAlbum, type MonitorOption, type MusicRelease } from '@/api/music'
import type { Song } from '@/player'
import { formatBytes, parseInstant } from '@/ui/format'
import { statuses, type Status } from '@/ui/status'
import { failureText } from '@/ui/transfer-failure'

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const owned = (album: Album) => album.size > 0

// The server's album status in the shared vocabulary. A cancelled download has no word of its own,
// so it reads as what the album is without it: missing when monitored, unmonitored otherwise.
export function albumStatus(album: Album, now = new Date()): Status {
  switch (album.status) {
    case 'downloading':
      return statuses.downloading()
    case 'importing':
      return statuses.importing
    case 'paused':
      return statuses.paused
    case 'cutoff-unmet':
      return statuses.upgradeWanted
    case 'failed':
      return statuses.failed(failureText(album.error) || undefined)
    case 'available':
      return statuses.downloaded
  }
  if (owned(album)) return statuses.downloaded
  if (!album.monitored) return statuses.unmonitored
  const release = parseInstant(album.releaseDate)
  return release && release > now ? statuses.comingSoon(album.releaseDate) : statuses.missing
}

// The artist's most pressing album state, as the server ranks them.
export function artistStatus(artist: Artist): Status {
  const albums = artist.albums ?? []
  switch (artist.status) {
    case 'downloading':
      return statuses.downloading()
    case 'paused':
      return statuses.paused
    case 'wanted':
    case 'cancelled':
      return albums.some((album) => album.status === 'cutoff-unmet') && !albums.some((album) => album.status === 'wanted') ? statuses.upgradeWanted : statuses.missing
    case 'failed':
      return statuses.failed()
    case 'available':
      return statuses.downloaded
    default:
      return statuses.unmonitored
  }
}

// What /music/wanted returns: monitored albums still missing files, below cutoff, downloading, or failed.
export const isWanted = (album: Album) => album.monitored && ['wanted', 'cutoff-unmet', 'downloading', 'failed'].includes(album.status)


export type MusicView = 'albums' | 'artists' | 'wanted'

// The person's Jellyfin favourites that Constellarr manages, linked to its albums for pages and covers, and how many are left
// out because they exist only in Jellyfin. A song's key is its Jellyfin item, since favourites name no Constellarr track.
export function favouriteMusic(items: FavouriteItem[], held: HeldAlbum[], artists: Artist[]) {
  const albums = new Map(artists.flatMap((artist) => artist.albums ?? []).map((album) => [album.id, album]))
  const holding = new Map(held.flatMap(({ itemId, albumId }) => (albums.has(albumId) ? [[itemId, albums.get(albumId)!] as const] : [])))
  const songs = items.flatMap((item): Song[] => {
    const album = item.Type === 'Audio' && item.AlbumId ? holding.get(item.AlbumId) : undefined
    if (!album || !item.AlbumId) return []
    const artist = item.Artists?.join(', ') || item.AlbumArtist || album.artistName
    return [{ key: item.Id, title: item.Name ?? '', artist, album: album.title, duration: (item.RunTimeTicks ?? 0) / 1e7, cover: coverPath(album), itemId: item.Id, albumItemId: item.AlbumId, ...audioFormat(item.MediaSources?.[0]), albumId: album.id, artistId: album.artistId }]
  })
  const favouriteAlbums = items.flatMap((item) => (item.Type === 'MusicAlbum' && holding.has(item.Id) ? [holding.get(item.Id)!] : []))
  return { songs, albums: favouriteAlbums, outside: items.length - songs.length - favouriteAlbums.length }
}

const matches = (needle: string, ...texts: string[]) => texts.some((text) => text.toLocaleLowerCase().includes(needle))

const byArtist = (a: Album, b: Album) => a.artistName.localeCompare(b.artistName) || a.year - b.year || a.title.localeCompare(b.title)

// The library's albums (or wanted albums) by artist then year, or its artists by sort name, narrowed by a search.
export function musicItems(artists: Artist[], view: MusicView, search: string): (Album | Artist)[] {
  const needle = search.trim().toLocaleLowerCase()
  if (view === 'artists') {
    return artists.filter((artist) => matches(needle, artist.name, artist.sortName)).sort((a, b) => (a.sortName || a.name).localeCompare(b.sortName || b.name))
  }
  return artists
    .flatMap((artist) => artist.albums ?? [])
    .filter((album) => (view === 'albums' || isWanted(album)) && matches(needle, album.title, album.artistName))
    .sort(byArtist)
}

// How many items a view holds before any search, without sorting them.
export function musicCount(artists: Artist[], view: MusicView) {
  if (view === 'artists') return artists.length
  const albums = artists.flatMap((artist) => artist.albums ?? [])
  return view === 'albums' ? albums.length : albums.filter(isWanted).length
}

// Albums and EPs nobody has asked for yet by these artists, newest first; singles, live records and compilations would drown them.
export function missingAlbums(artists: Artist[], limit = 6): Album[] {
  return artists
    .flatMap((artist) => artist.albums ?? [])
    .filter((album) => album.size === 0 && !album.monitored && album.status === 'unmonitored' && ['album', 'ep', ''].includes(album.type.toLowerCase()))
    .sort((left, right) => right.year - left.year || left.artistName.localeCompare(right.artistName) || left.title.localeCompare(right.title))
    .slice(0, limit)
}

// Downloaded album release-group IDs; catalogued albums without files remain requestable.
export function downloadedAlbumIds(artists: readonly { albums?: readonly Pick<Album, 'musicBrainzId' | 'status' | 'size' | 'files'>[] | null }[]): Set<string> {
  return new Set(
    artists
      .flatMap((artist) => artist.albums ?? [])
      .filter((album) => album.musicBrainzId && (album.status === 'available' || album.status === 'cutoff-unmet' || album.size > 0 || (album.files ?? []).some((file) => !file.missing)))
      .map((album) => album.musicBrainzId.toLowerCase()),
  )
}

// "3 of 5 albums" until everything is downloaded, then "5 albums".
export function albumCount(albums: Album[]) {
  if (albums.length === 0) return 'No albums yet'
  const have = albums.filter(owned).length
  return have === albums.length ? plural(albums.length, 'album') : `${have} of ${plural(albums.length, 'album')}`
}

const groups = [
  { title: 'Albums', match: (album: Album) => album.type.toLowerCase() === 'album' || !album.type },
  { title: 'Singles & EPs', match: (album: Album) => ['single', 'ep'].includes(album.type.toLowerCase()) },
  { title: 'Live, compilations & more', match: (album: Album) => !['album', 'single', 'ep', ''].includes(album.type.toLowerCase()) },
]

// An artist's releases grouped like the web app, newest first; empty groups are left out.
export const albumGroups = (albums: Album[]) =>
  groups
    .map(({ title, match }) => ({ title, albums: albums.filter(match).sort((a, b) => b.year - a.year || a.title.localeCompare(b.title)) }))
    .filter((group) => group.albums.length > 0)

const typeLabels: Record<string, string> = { album: 'Album', ep: 'EP', single: 'Single', live: 'Live', compilation: 'Compilation', soundtrack: 'Soundtrack', broadcast: 'Broadcast', other: 'Other' }
export const typeLabel = (type: string) => typeLabels[type.toLowerCase()] ?? (type ? type[0].toUpperCase() + type.slice(1) : 'Album')

export type TrackRow = { key: string; disc: number; number: number; title: string; artist: string; duration: number; hasFile: boolean }

// The tracklist with whether each track has a file, which the server decides, often from the album's files rather than the track's own; an album without a tracklist lists its files instead.
export function trackRows(album: Album): TrackRow[] {
  if (album.tracks?.length) {
    return album.tracks.map((track) => ({ key: track.id, disc: track.disc || 1, number: track.number, title: track.title, artist: track.artist, duration: track.durationMs / 1000, hasFile: !track.missing }))
  }
  return (album.files ?? []).map((file) => ({
    key: file.path,
    disc: file.disc || 1,
    number: file.number,
    title: file.trackTitle || (file.path.split('/').pop() ?? file.path),
    artist: '',
    duration: 0,
    hasFile: !file.missing,
  }))
}

// The album's songs Jellyfin can stream, disc by disc as the page lists them, and how many files on disk Jellyfin lacks so far.
export function albumSongs(album: Album, playback: AlbumPlayback) {
  const onDisk = trackRows(album)
    .filter((row) => row.hasFile)
    .sort((a, b) => a.disc - b.disc)
  const songs = onDisk.flatMap((row): Song[] => {
    // A row's key is its track id, or its file's path when there is no tracklist.
    const item = playback.tracks.find((track) => track.trackId === row.key || track.path === row.key)
    if (!item) return []
    const file = album.files?.find((candidate) => candidate.path === item.path) ?? album.tracks?.find((track) => track.id === row.key)?.file
    const format = file?.format ?? ''
    return [{ key: row.key, title: row.title, artist: row.artist || album.artistName, album: album.title, duration: row.duration, cover: coverPath(album), itemId: item.itemId, albumItemId: playback.itemId, format, lossless: file?.lossless ?? false, albumId: album.id, artistId: album.artistId }]
  })
  return { songs, missing: onDisk.length - songs.length }
}

const monitorWords: Record<MonitorOption, string> = { all: 'every album', future: 'new releases', missing: 'missing albums', none: 'nothing' }

export const monitorOption = (artist: Artist): MonitorOption => (artist.monitored ? ((artist.monitorOption || 'all') as MonitorOption) : 'none')

export const monitoringSentence = (artist: Artist) => `Monitoring ${monitorWords[monitorOption(artist)]}`

// Format, bitrate, size, and where it comes from, e.g. "FLAC · 412 MB · NZBGeek" or "MP3 320 kbps · 98 MB · Torrent · 12 seeders".
export function releaseDetail(release: MusicRelease) {
  const { format, bitrateKbps, lossless } = release.decision
  const quality = [format.toUpperCase(), !lossless && bitrateKbps > 0 ? `${bitrateKbps} kbps` : ''].filter(Boolean).join(' ')
  const seeders = release.protocol === 'torrent' && release.seeders !== undefined ? plural(release.seeders, 'seeder') : ''
  return [quality, formatBytes(release.size), release.source || (release.protocol === 'torrent' ? 'Torrent' : 'Usenet'), seeders].filter(Boolean).join(' · ')
}
