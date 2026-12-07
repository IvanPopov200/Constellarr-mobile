import type { Album, Artist, MonitorOption, MusicAutoSearchResult, MusicRelease } from '@/api/music'
import { indexerWarning, type AutoSearchFeedback } from '@/features/library/library-model'
import { formatBytes, parseInstant } from '@/ui/format'
import { statuses, type Status } from '@/ui/status'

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
      return statuses.failed(album.error)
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

// The tracklist with whether each track has a file; an album without a tracklist lists its files instead.
export function trackRows(album: Album): TrackRow[] {
  if (album.tracks?.length) {
    return album.tracks.map((track) => ({ key: track.id, disc: track.disc || 1, number: track.number, title: track.title, artist: track.artist, duration: track.durationMs / 1000, hasFile: !track.missing && Boolean(track.file) }))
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

export const monitorOptions: { value: MonitorOption; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'future', label: 'New' },
  { value: 'missing', label: 'Missing' },
  { value: 'none', label: 'None' },
]

const monitorWords: Record<MonitorOption, string> = { all: 'every album', future: 'new releases', missing: 'missing albums', none: 'nothing' }

const queued = 'Constellarr may then queue downloads automatically, without asking again.'

// Monitoring options that send automation after albums ask first, saying what may download.
export function monitorWarning(option: MonitorOption, name: string) {
  if (option === 'all') return `Every album by ${name} will be monitored, and the ones without files will be searched for. ${queued}`
  if (option === 'missing') return `Albums by ${name} without files will be monitored and searched for. ${queued}`
  if (option === 'future') return `New releases by ${name} will be monitored and searched for as they appear. ${queued}`
  return null
}

// Refreshing a monitored artist adds new releases from MusicBrainz as monitored albums.
export const refreshWarning = (artist: Artist) =>
  monitorOption(artist) === 'none' ? null : `New releases by ${artist.name} found on MusicBrainz will be added as monitored albums and searched for. ${queued}`

export const monitorOption = (artist: Artist): MonitorOption => (artist.monitored ? ((artist.monitorOption || 'all') as MonitorOption) : 'none')

export const monitoringSentence = (artist: Artist) => `Monitoring ${monitorWords[monitorOption(artist)]}`

// Format, bitrate, size, and where it comes from, e.g. "FLAC · 412 MB · NZBGeek" or "MP3 320 kbps · 98 MB · Torrent · 12 seeders".
export function releaseDetail(release: MusicRelease) {
  const { format, bitrateKbps, lossless } = release.decision
  const quality = [format.toUpperCase(), !lossless && bitrateKbps > 0 ? `${bitrateKbps} kbps` : ''].filter(Boolean).join(' ')
  const seeders = release.protocol === 'torrent' && release.seeders !== undefined ? plural(release.seeders, 'seeder') : ''
  return [quality, formatBytes(release.size), release.source || (release.protocol === 'torrent' ? 'Torrent' : 'Usenet'), seeders].filter(Boolean).join(' · ')
}

export const albumAutoSearchWarning = (album: Pick<Album, 'title' | 'size'>) =>
  album.size > 0
    ? `Constellarr will search your indexers for ${album.title} and immediately start downloading the best upgrade that fits the quality profile, which may replace its existing tracks.`
    : `Constellarr will search your indexers for ${album.title} and immediately start downloading the best release that fits the quality profile.`

export function describeMusicAutoSearch(result: MusicAutoSearchResult): AutoSearchFeedback {
  const warning = indexerWarning(result.failures)
  if (result.grabbed || result.job) {
    const label = result.grabbed ? `${result.grabbed.title} (${releaseDetail(result.grabbed)})` : result.job?.title || 'The best matching release'
    return { tone: 'success', title: 'Download started', message: `${label} is now queued to download.`, warning }
  }
  const checked = `Considered ${plural(result.considered, 'release')}.`
  const reason = result.reason?.trim()
  return { tone: 'info', title: 'No release grabbed', message: `${checked} ${reason || (result.considered > 0 ? 'None fits the quality profile.' : 'No releases were found.')}`, warning }
}
