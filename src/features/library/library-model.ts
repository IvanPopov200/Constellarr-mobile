import type { Transfer } from '@/api/events'
import type { IndexerFailure, MediaFile, Movie, Release } from '@/api/movies'
import type { MusicRelease } from '@/api/music'
import type { Stream } from '@/api/subtitles'
import type { Episode, Series } from '@/api/tv'
import { formatBytes, formatRelative, parseInstant } from '@/ui/format'
import { statuses, type Status } from '@/ui/status'
import { bestFile, movieState, movieStatus, releaseDay, seriesState, seriesStatus, usableFiles, type State } from '@/ui/title-status'

// The status derivations live in src/ui/title-status, shared with Home.
export { bestFile, episodeState, episodeStatus, movieState, movieStatus, releaseDay, seasonState, seriesState, seriesStatus, statusFor, upcomingDay, usableFiles, type State } from '@/ui/title-status'

// Records a transfer's whole percentage when it downloads one of these movies; the same object back when nothing shown changed.
export function withTransfer(percents: Record<string, number>, movies: Movie[], transfer: Transfer) {
  const percent = Math.floor(transfer.percent)
  if (percents[transfer.id] === percent || !movies.some((movie) => movie.jobId === transfer.id && movie.status === 'downloading')) return percents
  return { ...percents, [transfer.id]: percent }
}

// A downloading movie's percentage, live when a transfer event has given one.
export const liveProgress = (movie: Movie, percents: Record<string, number>) => (movie.status === 'downloading' && movie.jobId ? (percents[movie.jobId] ?? movie.progress) : movie.progress)

export type Filter = 'all' | 'missing' | 'downloading' | 'downloaded' | 'soon' | 'unmonitored'

const filterStates: Record<Filter, State[] | null> = {
  all: null,
  missing: ['missing', 'failed'],
  downloading: ['downloading', 'importing', 'paused'],
  downloaded: ['downloaded', 'upgrade'],
  soon: ['soon'],
  unmonitored: ['unmonitored'],
}

export const filters: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'missing', label: statuses.missing.label },
  { value: 'downloading', label: statuses.downloading().label },
  { value: 'downloaded', label: statuses.downloaded.label },
  { value: 'soon', label: statuses.comingSoon().label },
  { value: 'unmonitored', label: statuses.unmonitored.label },
]

export type Sort = 'added' | 'title' | 'released' | 'rating' | 'size'

// order says how the titles run, after how many there are.
export const sorts: { value: Sort; label: string; order: string }[] = [
  { value: 'title', label: 'Title', order: 'A to Z' },
  { value: 'added', label: 'Recently added', order: 'last added first' },
  { value: 'released', label: 'Release date', order: 'newest first' },
  { value: 'rating', label: 'Rating', order: 'best rated first' },
  { value: 'size', label: 'Size', order: 'largest first' },
]

// A poster in the library grid with what sorting, filtering, and search need.
export type Card = {
  id: string
  title: string
  year: number
  poster: string
  state: State
  status: Status
  // Something of it is on disk, so it can be played whatever else it still waits for.
  playable: boolean
  added: string
  released: string | null
  rating: number | null
  size: number | null
  search: string
  // The running transfer and how far it was when the list loaded; live percentages replace that.
  job?: string
  progress?: number
}

const searchText = (title: Movie['metadata'], extra: (string | null | undefined)[] = []) =>
  [title.title, title.imdbId, title.year > 0 ? String(title.year) : '', ...(title.genres ?? []), ...(title.directors ?? []), ...(title.cast ?? []), ...extra].join(' ').toLowerCase()

const positive = (value: number | null | undefined) => (typeof value === 'number' && value > 0 ? value : null)

export const movieCard = (movie: Movie): Card => ({
  id: movie.id,
  title: movie.metadata.title || 'Untitled',
  year: movie.metadata.year,
  poster: movie.metadata.poster,
  state: movieState(movie),
  status: movieStatus(movie),
  playable: usableFiles(movie.files).length > 0,
  added: movie.addedAt,
  released: releaseDay(movie.metadata.released),
  rating: positive(movie.metadata.rating),
  size: bestFile(movie.files)?.size ?? null,
  search: searchText(movie.metadata, [movie.collection, ...(movie.tags ?? [])]),
  job: movie.status === 'downloading' ? movie.jobId : undefined,
  progress: movie.status === 'downloading' ? movie.progress : undefined,
})

export const seriesCard = (series: Series): Card => ({
  id: series.id,
  title: series.metadata.title || 'Untitled',
  year: series.metadata.year,
  poster: series.metadata.poster,
  state: seriesState(series),
  status: seriesStatus(series),
  playable: series.downloaded > 0,
  added: series.addedAt,
  released: releaseDay(series.metadata.released) ?? (series.metadata.year > 0 ? `${series.metadata.year}-01-01` : null),
  rating: positive(series.metadata.rating),
  size: null,
  search: searchText(series.metadata, series.tags ?? []),
})

const sortValue: Record<Sort, (card: Card) => string | number | null> = {
  added: (card) => Date.parse(card.added) || null,
  title: (card) => card.title,
  released: (card) => card.released,
  rating: (card) => card.rating,
  size: (card) => card.size,
}

// Titles read A–Z, everything else newest or largest first; unknown values stay last and ties fall back to the title.
export function arrange(cards: Card[], { query, filter, sort }: { query: string; filter: Filter; sort: Sort }) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const states = filterStates[filter]
  const byTitle = (a: Card, b: Card) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })
  return cards
    .filter((card) => (!states || states.includes(card.state)) && words.every((word) => card.search.includes(word)))
    .sort((a, b) => {
      const left = sortValue[sort](a)
      const right = sortValue[sort](b)
      if (sort === 'title' || left === right) return byTitle(a, b)
      if (left === null || right === null) return left === null ? 1 : -1
      return left < right ? 1 : -1
    })
}

export const seasonLabel = (season: number) => (season === 0 ? 'Specials' : `Season ${season}`)

export const episodeCode = (episode: Pick<Episode, 'season' | 'number'>) => `S${String(episode.season).padStart(2, '0')}E${String(episode.number).padStart(2, '0')}`

// Seasons in order with specials last, each with its episodes in order.
export function seasons(episodes: Episode[]) {
  const grouped = new Map<number, Episode[]>()
  for (const episode of [...episodes].sort((a, b) => a.number - b.number)) grouped.set(episode.season, [...(grouped.get(episode.season) ?? []), episode])
  return [...grouped].sort(([a], [b]) => (a === 0 ? 1 : b === 0 ? -1 : a - b)).map(([season, list]) => ({ season, episodes: list }))
}

export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// What files take on disk, counting one that several episodes share once.
export const diskSize = (files: MediaFile[]) => [...new Map(files.map((file) => [`${file.rootId}:${file.path}`, file.size])).values()].reduce((total, size) => total + size, 0)

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path

// Indexers that failed or were skipped, so a short or empty result is not taken for everything there is.
export const indexerWarning = (failures: IndexerFailure[]) =>
  failures.length === 0 ? null : `Not every indexer answered, so results may be missing. ${failures.map(({ indexer, error, until }) => `${indexer}: ${error}${until ? `, tried again ${formatRelative(until)}` : ''}`).join('; ')}.`

export function releaseFacts(release: Release) {
  const via = release.protocol === 'torrent' ? `Torrent${release.seeders == null ? '' : ` · ${release.seeders} seeders`}` : 'Usenet'
  const { quality, codec, hdr, audio, language } = release.decision.details
  return [quality, codec, hdr, audio, language, formatBytes(release.size), release.pack && 'Pack', release.episodeIds && release.episodeIds.length > 1 && `${release.episodeIds.length} episodes`, via, release.source, parseInstant(release.published) && formatRelative(release.published)].filter(Boolean).join(' · ')
}

// A rejected release can still be grabbed when the person overrides the profile, unless the server forbids it.
export const canGrab = (release: Release | MusicRelease) =>
  release.decision.allowed || ('album' in release ? release.decision.overridable : release.overridable !== false)

// erases: what an import replaces is deleted for good.
export function grabMessage(release: Release | MusicRelease, hasFiles = false, erases = false) {
  const via = release.protocol === 'torrent' ? 'the torrent client' : 'Usenet'
  const reasons = (release.decision.reasons ?? []).join(', ') || 'no reason given'
  const episodes = 'episodeIds' in release && release.episodeIds && release.episodeIds.length > 1 ? ` This covers ${release.episodeIds.length} episodes.` : ''
  const override = release.decision.allowed ? '' : ` It does not meet the quality profile (${reasons}).`
  return `${release.title} (${formatBytes(release.size)}) will download through ${via}.${episodes}${override}${hasFiles || release.decision.upgrade || episodes ? ` Importing it may replace existing files${erases ? ', which are then permanently deleted' : ''}.` : ''}`
}

export const subtitleLabel = ({ language, forced, hi }: { language: string; forced: boolean; hi: boolean }) => [language.toUpperCase() || 'Unknown', forced && 'Forced', hi && 'HI'].filter(Boolean).join(' · ')

const channelLayout = (channels?: number) => (channels ? (channels > 2 ? `${channels - 1}.1` : `${channels}.0`) : '')

// "ENG EAC3 5.1, JPN AAC 2.0" for audio; "ENG, FRE Forced" for subtitles inside the file.
export function streamSummary(streams: Stream[], type: Stream['type']) {
  return streams
    .filter((stream) => stream.type === type)
    .map((stream) =>
      type === 'audio'
        ? [stream.language.toUpperCase() || 'Unknown', stream.codec.toUpperCase(), channelLayout(stream.channels)].filter(Boolean).join(' ')
        : subtitleLabel(stream).replaceAll(' · ', ' '),
    )
    .join(', ')
}
