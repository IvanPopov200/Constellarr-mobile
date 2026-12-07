import { ApiError } from '@/api/client'
import type { Transfer } from '@/api/events'
import type { AutoSearchResult, IndexerFailure, MediaFile, Movie, Release } from '@/api/movies'
import type { Sidecar, Stream, SubtitleResult } from '@/api/subtitles'
import type { Episode, Series } from '@/api/tv'
import { formatBytes, formatRelative, parseInstant } from '@/ui/format'
import { statuses, type Status } from '@/ui/status'
import { bestFile, movieState, movieStatus, releaseDay, seriesState, seriesStatus, type State } from '@/ui/title-status'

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

// A refresh can list episodes this series' monitoring would then search for, and can give any monitored episode, even one
// monitored by hand under None, an air date that has passed; so every refresh of a series that downloads automatically asks.
// The server counts today (UTC) as both upcoming and aired, so a series monitoring only future episodes can download today's.
export function refreshWarning(series: Pick<Series, 'monitored' | 'autoDownload' | 'monitorMode'>) {
  if (!series.monitored || series.autoDownload === false) return null
  const listed = ['none', 'existing'].includes(series.monitorMode)
    ? ''
    : `Episodes listed since the last refresh ${series.monitorMode === 'future' ? 'that air today' : 'that have already aired'} will be monitored and searched for. `
  return `${listed}A refresh can also change air dates, and monitored episodes that have then aired without a file will be searched for. ${queued}`
}

// A download is saved as video.language[.forced][.hi].format and replaces only a file of exactly that name. The server picks
// the format from the downloaded file and spells the language its own way (Film.eng.srt is read as English but Film.en.srt is
// written), so no listed file can be named as the one replaced; a likely replacement is only said to be possible.
export function subtitleReplacement(sidecars: Sidecar[] | undefined, result: SubtitleResult) {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const similar = sidecars?.some((sidecar) => same(sidecar.language, result.language) && sidecar.forced === result.forced && sidecar.hi === result.hi)
  const rule = 'If a file with exactly the same name is already there, the new one replaces it, and the old one moves to the .recycle folder inside the library folder.'
  return similar ? `${subtitleLabel(result)} subtitles are already there. ${rule}` : rule
}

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

export type AutoSearchFeedback = { tone: 'success' | 'info'; title: string; message: string; warning: string | null }

export const isConflict = (error: unknown): error is ApiError => error instanceof ApiError && error.status === 409

// Automatic search starts downloads in one request, so it explains what may download or replace existing files first.
export function autoSearchWarning(what: string, kind: 'movie' | 'episode' | 'season' | 'series', hasFiles: boolean) {
  if (kind === 'movie') {
    return hasFiles
      ? `Constellarr will search your indexers for ${what} and immediately start downloading the best upgrade that fits the quality profile, which may replace its existing file.`
      : `Constellarr will search your indexers for ${what} and immediately start downloading the best release that fits the quality profile.`
  }
  if (kind === 'episode') {
    return hasFiles
      ? `Automatic search only considers monitored, aired episodes. Constellarr will search your indexers for ${what} if it is monitored and has aired, and immediately start downloading the best upgrade that fits the quality profile, which may replace its existing file; a matching season pack or multi-episode release may also replace other episode files.`
      : `Automatic search only considers monitored, aired episodes. Constellarr will search your indexers for ${what} if it is monitored and has aired, and immediately start downloading the best release that fits the quality profile; a matching season pack or multi-episode release may also replace other episode files.`
  }
  return hasFiles
    ? `Constellarr will search your indexers for monitored, aired episodes of ${what} that need a download or upgrade and immediately start downloading the best matching releases, which may replace existing episode files.`
    : `Constellarr will search your indexers for monitored, aired episodes of ${what} and immediately start downloading the best matching releases.`
}

// Summarizes a movie or TV automatic search response, keeping partial early-stop reasons and indexer failures visible.
export function describeAutoSearch(result: AutoSearchResult): AutoSearchFeedback {
  const warning = indexerWarning(result.failures)
  const reason = result.reason?.trim()
  if (result.grabbed > 0) {
    const titles = result.jobs.map((job) => job.title).filter(Boolean)
    const base =
      result.grabbed === 1
        ? titles[0]
          ? `${titles[0]} is now queued to download.`
          : 'Queued 1 download.'
        : `Queued ${result.grabbed} downloads${titles.length === 0 ? '' : titles.length <= 3 ? `: ${titles.join(', ')}` : `: ${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more`}.`
    return { tone: 'success', title: result.grabbed === 1 ? 'Download started' : 'Downloads started', message: reason ? `${base} ${reason}` : base, warning }
  }
  const checked = result.considered > 0 ? `Considered ${result.considered} ${result.considered === 1 ? 'release' : 'releases'}.` : ''
  const detail = reason || (result.considered > 0 ? 'None fits the quality profile.' : 'No releases were found.')
  return { tone: 'info', title: 'No release grabbed', message: [checked, detail].filter(Boolean).join(' '), warning }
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
