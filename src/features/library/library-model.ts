import type { Transfer } from '@/api/events'
import type { IndexerFailure, MediaFile, Movie, Release } from '@/api/movies'
import type { Stream } from '@/api/subtitles'
import type { Episode, Series } from '@/api/tv'
import { formatBytes, formatRelative, parseInstant } from '@/ui/format'
import { statuses, type Status } from '@/ui/status'

// One presentational state per title, shared by labels, filters, and sorting.
export type State = 'downloaded' | 'upgrade' | 'missing' | 'soon' | 'downloading' | 'importing' | 'paused' | 'failed' | 'unmonitored'

const running: Record<string, State | undefined> = { queued: 'downloading', downloading: 'downloading', importing: 'importing', paused: 'paused', failed: 'failed', 'import-failed': 'failed' }

export const usableFiles = (files: MediaFile[] | null | undefined) => (files ?? []).filter((file) => !file.missing)

// The copy the profile scores highest, which is the one that plays.
export const bestFile = (files: MediaFile[] | null | undefined) => usableFiles(files).reduce<MediaFile | null>((best, file) => (!best || file.score > best.score ? file : best), null)

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const pad = (value: string) => value.padStart(2, '0')

const named = (year: string, month: string, day: string) => {
  const index = months.indexOf(month.toLowerCase())
  return index < 0 ? null : `${year}-${pad(String(index + 1))}-${pad(day)}`
}

// Every form the server accepts ("2026-12-08", "2026/12/08", "08 Dec 2026", "Dec 8, 2026", "2026-12", "2026") as ISO:
// "2026-12-08", or "2026-12" and "2026" when that is all it says, which sort and parse as their first day. Anything else is unknown.
export function releaseDay(value: string | null | undefined) {
  const text = (value ?? '').trim()
  const numeric = /^(\d{4})(?:[-/](\d{2})(?:[-/](\d{2})(?:T.*)?)?)?$/.exec(text)
  const dayFirst = /^(\d{1,2}) ([a-z]{3}) (\d{4})$/i.exec(text)
  const monthFirst = /^([a-z]{3}) (\d{1,2}), (\d{4})$/i.exec(text)
  const day = numeric
    ? [numeric[1], numeric[2], numeric[3]].filter(Boolean).join('-')
    : dayFirst
      ? named(dayFirst[3], dayFirst[2], dayFirst[1])
      : monthFirst && named(monthFirst[3], monthFirst[1], monthFirst[2])
  return day && parseInstant(day) ? day : null
}

// A day still ahead of today, where the person is; past and unknown days give nothing to show.
export function upcomingDay(day: string | null | undefined, now = new Date()) {
  const date = parseInstant(day)
  return date && date.getTime() >= new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() ? day : null
}

export function movieState(movie: Movie): State {
  const active = running[movie.status]
  if (active) return active
  switch (movie.status) {
    // Like the web app, a title nobody monitors reads Unmonitored even with a file.
    case 'available':
      return movie.monitored ? 'downloaded' : 'unmonitored'
    case 'cutoff-unmet':
      return 'upgrade'
    case 'wanted':
      return 'missing'
    // The server's "missing" is a monitored movie below its minimum availability: not out yet.
    case 'missing':
      return 'soon'
    case 'unmonitored':
      return 'unmonitored'
  }
  if (!movie.monitored) return 'unmonitored'
  return bestFile(movie.files) ? 'downloaded' : 'missing'
}

// wanted also counts upgrades. The episodes, when loaded, or a missing count tell the two apart;
// without either, a series with a file for every episode can only want upgrades.
export function seriesState(series: Series): State {
  const active = running[series.status]
  if (active) return active
  if (!series.monitored) return 'unmonitored'
  const missing = series.episodes?.length ? series.episodes.some((episode) => episodeState(episode) === 'missing') : (series.missing ?? (series.downloaded < series.total ? series.wanted : 0)) > 0
  if (missing) return 'missing'
  if (series.wanted > 0 || series.status === 'cutoff-unmet') return 'upgrade'
  return series.downloaded > 0 ? 'downloaded' : 'soon'
}

export function episodeState(episode: Episode): State {
  const active = running[episode.status]
  if (active) return active
  switch (episode.status) {
    case 'available':
      return 'downloaded'
    case 'cutoff-unmet':
      return 'upgrade'
    case 'unmonitored':
      return 'unmonitored'
    // For episodes the server says wanted once aired and missing before.
    case 'wanted':
      return 'missing'
    case 'missing':
      return 'soon'
  }
  if (bestFile(episode.files)) return 'downloaded'
  return episode.monitored ? 'missing' : 'unmonitored'
}

const seasonPriority: State[] = ['downloading', 'importing', 'paused', 'failed', 'missing', 'upgrade', 'soon', 'downloaded', 'unmonitored']

// The state that most needs attention among a season's episodes.
export function seasonState(episodes: Episode[]): State {
  const states = new Set(episodes.map(episodeState))
  return seasonPriority.find((state) => states.has(state)) ?? 'soon'
}

type Detail = { progress?: number | null; date?: string | null; error?: string | null }

const statusOf: Record<State, (detail: Detail) => Status> = {
  downloaded: () => statuses.downloaded,
  upgrade: () => statuses.upgradeWanted,
  missing: () => statuses.missing,
  soon: ({ date }) => statuses.comingSoon(date),
  downloading: ({ progress }) => statuses.downloading(progress),
  importing: () => statuses.importing,
  paused: () => statuses.paused,
  failed: ({ error }) => statuses.failed(error),
  unmonitored: () => statuses.unmonitored,
}

export const statusFor = (state: State, detail: Detail = {}) => statusOf[state](detail)

export const movieStatus = (movie: Movie) => statusFor(movieState(movie), { progress: movie.progress, date: upcomingDay(releaseDay(movie.metadata.released)), error: movie.error })

export const seriesStatus = (series: Series) => statusFor(seriesState(series), { error: series.error })

export const episodeStatus = (episode: Episode) => statusFor(episodeState(episode), { date: upcomingDay(episode.airDate), error: episode.error })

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

export const sorts: { value: Sort; label: string }[] = [
  { value: 'added', label: 'Recently added' },
  { value: 'title', label: 'Title' },
  { value: 'released', label: 'Release date' },
  { value: 'rating', label: 'Rating' },
  { value: 'size', label: 'Size' },
]

// A poster in the library grid with what sorting, filtering, and search need.
export type Card = {
  id: string
  title: string
  year: number
  poster: string
  state: State
  status: Status
  added: string
  released: string | null
  rating: number | null
  size: number | null
  search: string
  // The running transfer, whose live percentage replaces the one in status.
  job?: string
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
  added: movie.addedAt,
  released: releaseDay(movie.metadata.released),
  rating: positive(movie.metadata.rating),
  size: bestFile(movie.files)?.size ?? null,
  search: searchText(movie.metadata, [movie.collection, ...(movie.tags ?? [])]),
  job: movie.status === 'downloading' ? movie.jobId : undefined,
})

export const seriesCard = (series: Series): Card => ({
  id: series.id,
  title: series.metadata.title || 'Untitled',
  year: series.metadata.year,
  poster: series.metadata.poster,
  state: seriesState(series),
  status: seriesStatus(series),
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

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path

// What the delete confirmation says will happen, file sizes included, so nobody removes more than they meant to.
// A file shared by several episodes counts once; companions names what moves with the files besides subtitles.
export function removalMessage(title: string, files: MediaFile[], deleteFiles: boolean, companions = 'their subtitles') {
  const kept = `${title} leaves the library and is no longer searched for. Running downloads are left alone.`
  if (!deleteFiles) return `${kept} Its files stay on disk.`
  const unique = [...new Map(files.map((file) => [`${file.rootId}:${file.path}`, file])).values()]
  const size = formatBytes(unique.reduce((total, file) => total + file.size, 0))
  return `${kept} ${unique.length === 1 ? 'Its file' : `Its ${unique.length} files`} (${size}) and ${companions} move to the .recycle folder inside the library folder.`
}

// Indexers that failed or were skipped, so a short or empty result is not taken for everything there is.
export const indexerWarning = (failures: IndexerFailure[]) =>
  failures.length === 0 ? null : `Not every indexer answered, so results may be missing. ${failures.map(({ indexer, error, until }) => `${indexer}: ${error}${until ? `, tried again ${formatRelative(until)}` : ''}`).join('; ')}.`

const queued = 'Constellarr may then queue a download automatically, without asking again.'

// Turning monitoring on lets automation download; these say so before it happens, and are null when nothing can be queued.
export const movieMonitorWarning = (movie: Movie, monitored: boolean) =>
  monitored && movie.autoDownload ? `${movie.metadata.title || 'This movie'} will be searched for whenever a matching release or an upgrade appears. ${queued}` : null

export const episodesMonitorWarning = (what: string, seriesMonitored: boolean, monitored: boolean) =>
  monitored && seriesMonitored ? `${what}: aired episodes without a file, or below the quality cutoff, will be searched for. ${queued}` : null

export function releaseFacts(release: Release) {
  const via = release.protocol === 'torrent' ? `${release.seeders ?? 0} seeders` : 'Usenet'
  return [release.decision.details.quality, formatBytes(release.size), release.pack && 'Season pack', via, release.source, parseInstant(release.published) && formatRelative(release.published)].filter(Boolean).join(' · ')
}

// A rejected release can still be grabbed when the person overrides the profile, unless the server forbids it.
export const canGrab = (release: Release) => release.decision.allowed || release.overridable !== false

export function grabMessage(release: Release) {
  const via = release.protocol === 'torrent' ? 'the torrent client' : 'Usenet'
  const reasons = (release.decision.reasons ?? []).join('; ') || 'no reason given'
  return `${release.title} (${formatBytes(release.size)}) will download through ${via}.${release.decision.allowed ? '' : ` It does not meet the quality profile: ${reasons}.`}`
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
