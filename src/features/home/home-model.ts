import type { Href } from 'expo-router'

import type { Alert } from '@/api/operations'
import type { Permission } from '@/api/auth'
import { ApiError } from '@/api/client'
import type { CalendarEntry, CalendarView } from '@/api/calendar'
import type { Explore, ExploreCard, ExploreRow } from '@/api/discovery'
import type { Job, JobLink, TorrentJob, TransferPolicy } from '@/api/downloads'
import type { JellyfinItem, JellyfinRows } from '@/api/home'
import type { Movie } from '@/api/movies'
import type { PlaybackTarget } from '@/api/playback'
import type { MediaRequest, RequestList } from '@/api/requests'
import type { Series } from '@/api/tv'
import { formatDate, formatDuration, parseInstant } from '@/ui/format'
import { jobReleasesHref, routes } from '@/ui/routes'
import { statuses, type Status } from '@/ui/status'
import { movieState, movieStatus, seriesState, seriesStatus, type State } from '@/ui/title-status'
import { failureText } from '@/ui/transfer-failure'

type MediaKind = 'movie' | 'tv' | 'music'

// What each section needs; the server still enforces every permission.
export function homeSections(can: (permission: Permission) => boolean) {
  const library = can('library.read')
  return {
    // Playing a matched title needs the library, as its title page does.
    jellyfin: library,
    alerts: can('monitoring.read'),
    downloads: can('downloads.read'),
    recent: library,
    comingUp: library,
    // The server lists a reader's own requests; approvers get everyone's and follow them in the Requests list instead.
    requests: can('requests.read') && !can('requests.approve'),
  }
}

export type Sections = ReturnType<typeof homeSections>

export const downloadsHref = '/downloads' as Href
export const calendarHref = '/calendar' as Href

const sentence = (text = '') => text.charAt(0).toUpperCase() + text.slice(1)
const time = (iso: string | undefined) => Date.parse(iso ?? '') || 0
const code = (season = 0, episode = 0) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`

// Continue watching and Next up

// Matched movies (and episodes with an episodeId) play directly in the app.
export function jellyfinTarget(item: JellyfinItem): PlaybackTarget | null {
  if (item.mediaType === 'movie') return item.libraryId ? { kind: 'movie', id: item.libraryId } : null
  return item.libraryId && item.episodeId ? { kind: 'episode', seriesId: item.libraryId, episodeId: item.episodeId } : null
}

// Matched TV episodes without an episodeId open their season (or series) in the library.
export function jellyfinHref(item: JellyfinItem): Href | null {
  if (item.mediaType !== 'tv' || !item.libraryId) return null
  return item.season !== undefined ? routes.season(item.libraryId, item.season) : routes.series(item.libraryId)
}

// A series episode reads as the series title with "S01E02 · Episode title" under it.
export function jellyfinLabel(item: JellyfinItem) {
  if (item.mediaType === 'movie') return { title: item.title, detail: '' }
  return {
    title: item.title,
    detail: [item.season !== undefined && item.episode !== undefined && code(item.season, item.episode), item.episodeTitle].filter(Boolean).join(' · '),
  }
}

export const watchedPercent = (item: JellyfinItem) => {
  const value = item.progress ?? 0
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
}

export const jellyfinRemaining = (item: JellyfinItem) =>
  item.minutesLeft && item.minutesLeft > 0 ? `${formatDuration(item.minutesLeft * 60)} left` : ''

// Transfers

export type ActiveTransfer = {
  key: string
  title: string
  poster?: string
  kind?: MediaKind
  status: Status
  percent: number
  bytesPerSecond: number
  remainingSeconds: number | null
  href: Href
}

export const transferHref = (protocol: 'usenet' | 'torrent', id: string): Href => ({ pathname: '/downloads/[protocol]/[id]', params: { protocol, id } })

// "Heat", "The Show · S01E02", "The Show · 3 episodes", "Artist – Album".
export function linkTitle(link: JobLink) {
  if (link.mediaType === 'music') return link.artist ? `${link.artist} – ${link.title}` : link.title
  const episodes = link.episodes ?? []
  if (link.mediaType === 'movie' || episodes.length === 0) return link.title
  return `${link.title} · ${episodes.length === 1 ? code(episodes[0].season, episodes[0].episode) : `${episodes.length} episodes`}`
}

const percentOf = (done: number, total: number) => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0)
const stage = (label: string): Status => ({ label, tone: 'signal', live: true })
const waiting = (label: string): Status => ({ label, tone: 'neutral' })

// Work still on its way into the library, in the order it was added so rows never jump; held is the queue-wide pause.
export function activeTransfers(jobs: Job[] = [], torrents: TorrentJob[] = [], held = false): ActiveTransfer[] {
  const rows: (ActiveTransfer & { added: string })[] = []
  for (const job of jobs) {
    const percent = job.bytesTotal > 0 ? percentOf(job.bytesDone, job.bytesTotal) : percentOf(job.segmentsDone, job.segmentsTotal)
    const status = jobStatus(job, percent, held)
    if (!status) continue
    const left = job.bytesTotal - job.bytesDone
    const speed = job.status === 'downloading' && !held ? job.bytesPerSecond : 0
    rows.push({
      ...base('usenet', job.id, job.link, job.title, job.createdAt),
      status,
      percent: status === statuses.importing ? 100 : percent,
      bytesPerSecond: speed,
      remainingSeconds: speed > 0 && left > 0 ? left / speed : null,
    })
  }
  for (const torrent of torrents) {
    const percent = torrent.bytesTotal > 0 ? percentOf(torrent.bytesDone, torrent.bytesTotal) : percentOf(torrent.piecesDone, torrent.piecesTotal)
    const status = torrentStatus(torrent, percent, held)
    if (!status) continue
    const moving = torrent.status === 'downloading' && !held
    rows.push({
      ...base('torrent', torrent.id, torrent.link, torrent.title || torrent.name || torrent.infoHash, torrent.addedAt),
      status,
      percent: status === statuses.importing ? 100 : percent,
      bytesPerSecond: moving ? torrent.downloadRate : 0,
      remainingSeconds: moving && torrent.etaSeconds > 0 ? torrent.etaSeconds : null,
    })
  }
  return rows.sort((a, b) => time(a.added) - time(b.added) || a.key.localeCompare(b.key)).map(({ added: _, ...row }) => row)
}

function base(protocol: 'usenet' | 'torrent', id: string, link: JobLink | undefined, name: string, added: string) {
  return { key: `${protocol}:${id}`, title: link ? linkTitle(link) : name, poster: link?.poster, kind: link?.mediaType, href: transferHref(protocol, id), added }
}

function jobStatus(job: Job, percent: number, held: boolean): Status | null {
  if (held && (job.status === 'queued' || job.status === 'downloading')) return waiting('Held')
  switch (job.status) {
    case 'queued':
      return waiting('Queued')
    case 'downloading':
      return statuses.downloading(percent)
    case 'paused':
      return job.pauseReason === 'manual' ? waiting('Paused by you') : statuses.paused
    case 'verifying':
    case 'repairing':
    case 'extracting':
      return stage(sentence(job.status))
    case 'completed':
      return job.link?.import === 'pending' ? statuses.importing : null
    default:
      return null
  }
}

function torrentStatus(torrent: TorrentJob, percent: number, held: boolean): Status | null {
  const processing = torrent.processing?.state
  if (processing === 'pending' || processing === 'running') return stage('Extracting')
  if (processing === 'failed') return null
  if (held && (torrent.status === 'queued' || torrent.status === 'downloading')) return waiting('Held')
  switch (torrent.status) {
    case 'queued':
      return waiting('Queued')
    case 'metadata':
      return stage('Finding metadata')
    case 'checking':
      return stage('Checking')
    case 'downloading':
      return statuses.downloading(percent)
    case 'paused':
      return statuses.paused
    case 'seeding':
    case 'completed':
      return torrent.link?.import === 'pending' ? statuses.importing : null
    default:
      return null
  }
}

// Needs attention

export type AttentionItem = { key: string; title: string; detail: string; tone: 'destructive' | 'signal'; href?: Href; releaseHref?: Href; poster?: string; kind?: MediaKind }

// Each rule in the web app's words, and where on the phone it can be dealt with; the rest is fixed in the web app.
const rules: Record<string, { title: string; href?: Href }> = {
  filesystem_low_space: { title: 'Low disk space', href: downloadsHref },
  provider_failures: { title: 'Provider failures' },
  download_import_failures: { title: 'Download and import failures', href: downloadsHref },
  job_stuck: { title: 'Stuck downloads', href: downloadsHref },
  db_health: { title: 'Database unreachable' },
}

export const shownFailures = 3

// downloads says whether the account may open Downloads, where some alerts are dealt with.
type AttentionInput = { alerts?: Alert[]; jobs?: Job[]; torrents?: TorrentJob[]; diskHold?: string; downloads?: boolean; chooseRelease?: boolean }

// Firing alerts, most severe first, then a disk-space hold, then the latest failed downloads; only what someone can act on.
export function attentionItems({ alerts = [], jobs = [], torrents = [], diskHold, downloads = true, chooseRelease = false }: AttentionInput): AttentionItem[] {
  const severity = { critical: 0, warning: 1, info: 2 }
  const items: AttentionItem[] = [...alerts]
    .sort((a, b) => (severity[a.severity] ?? 1) - (severity[b.severity] ?? 1))
    .map((alert) => {
      const rule = rules[alert.name]
      const href = downloads ? rule?.href : undefined
      const note = href ? '' : ' Open System health in the web app.'
      return { key: `alert:${alert.name}`, title: rule?.title ?? sentence(alert.name.replace(/_/g, ' ')), detail: `${alert.message ?? ''}${note}`.trim(), tone: alert.severity === 'critical' ? 'destructive' : 'signal', href }
    })
  if (diskHold && !alerts.some((alert) => alert.name === 'filesystem_low_space')) {
    items.push({ key: 'disk', title: 'Waiting for disk space', detail: sentence(diskHold), tone: 'signal', href: downloadsHref })
  }
  const failures = [
    ...jobs.flatMap((job) => {
      const importFailed = job.status === 'completed' && job.link?.import === 'failed'
      if (!(job.status === 'failed' && !job.replaced) && !importFailed) return []
      return [failure('usenet', job.id, job.link, job.title, importFailed ? undefined : job.error, job.finishedAt ?? job.updatedAt, chooseRelease)]
    }),
    ...torrents.flatMap((torrent) => {
      const importFailed = (torrent.status === 'seeding' || torrent.status === 'completed') && torrent.link?.import === 'failed'
      const processing = torrent.processing?.state === 'failed'
      if (torrent.status !== 'failed' && !processing && !importFailed) return []
      const error = processing ? torrent.processing?.error || 'The download could not be prepared for import.' : importFailed ? undefined : torrent.error
      return [failure('torrent', torrent.id, torrent.link, torrent.title || torrent.name, error, torrent.completedAt ?? torrent.updatedAt, chooseRelease)]
    }),
  ].sort((a, b) => time(b.at) - time(a.at) || a.key.localeCompare(b.key))
  items.push(...failures.slice(0, shownFailures).map(({ at: _, ...item }) => item))
  const more = failures.length - shownFailures
  if (more > 0) items.push({ key: 'failures', title: `${more} more failed ${more === 1 ? 'download' : 'downloads'}`, detail: 'Open Downloads for details.', tone: 'destructive', href: downloadsHref })
  return items
}

function failure(protocol: 'usenet' | 'torrent', id: string, link: JobLink | undefined, name: string, error: string | undefined, at: string, chooseRelease: boolean) {
  const detail = error === undefined ? 'The library could not import this download.' : failureText(error) || 'The download failed.'
  return {
    key: `${protocol}:${id}`,
    title: link ? linkTitle(link) : name,
    detail,
    tone: 'destructive' as const,
    href: transferHref(protocol, id),
    releaseHref: chooseRelease && link ? jobReleasesHref(link) : undefined,
    poster: link?.poster,
    kind: link?.mediaType,
    at,
  }
}

// Recently added

export type RecentCard = { key: string; title: string; poster: string; kind: 'movie' | 'tv'; status: Status | null; meta: string; href: Href }

// A title that is simply there shows its year instead of Downloaded.
const posterStatus = (state: State, status: () => Status) => (state === 'downloaded' ? null : status())

export const shownRecent = 12

export function recentlyAdded(movies: Movie[] = [], series: Series[] = [], limit = shownRecent): RecentCard[] {
  const year = (value: number, fallback: string) => (value > 0 ? String(value) : fallback)
  return [
    ...movies.map((movie) => ({ key: `movie:${movie.id}`, title: movie.metadata.title || 'Untitled', poster: movie.metadata.poster, kind: 'movie' as const, status: posterStatus(movieState(movie), () => movieStatus(movie)), meta: year(movie.metadata.year, 'Movie'), href: routes.movie(movie.id), added: movie.addedAt })),
    ...series.map((show) => ({ key: `tv:${show.id}`, title: show.metadata.title || 'Untitled', poster: show.metadata.poster, kind: 'tv' as const, status: posterStatus(seriesState(show), () => seriesStatus(show)), meta: year(show.metadata.year, 'Series'), href: routes.series(show.id), added: show.addedAt })),
  ]
    .sort((a, b) => time(b.added) - time(a.added) || a.key.localeCompare(b.key))
    .slice(0, limit)
    .map(({ added: _, ...card }) => card)
}

// Coming up

export type UpcomingRow = { key: string; title: string; day: string; isToday: boolean; what: string; detail: string; poster: string; kind: MediaKind; href?: Href }

// A local calendar day as "2026-12-08".
export function isoDay(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function addDays(day: string, days: number) {
  const [year, month, date] = day.split('-').map(Number)
  return isoDay(new Date(year, month - 1, date + days, 12))
}

export const upcomingDays = 14
export const shownUpcoming = 5

// The local day of an entry: its air instant's day where the server knows one, else its date as sent.
const entryDay = (entry: CalendarEntry) => {
  const at = entry.airsAt ? parseInstant(entry.airsAt) : null
  return at ? isoDay(at) : entry.date.slice(0, 10)
}

const dayName = (day: string, today: string) => (day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : formatDate(day))

function entryHref(entry: CalendarEntry): Href | undefined {
  if (!entry.libraryId) return undefined
  if (entry.mediaType === 'movie') return routes.movie(entry.libraryId)
  if (entry.mediaType === 'music') return routes.album(entry.libraryId)
  return entry.episodeId ? routes.episode(entry.libraryId, entry.episodeId) : routes.series(entry.libraryId)
}

// The next few releases from today on, in day and air-time order, each with its day and what it is.
export function comingUp(entries: CalendarEntry[] = [], today: string, limit = shownUpcoming): UpcomingRow[] {
  return entries
    .map((entry) => ({ entry, day: entryDay(entry), at: parseInstant(entry.airsAt)?.getTime() ?? 0 }))
    .filter(({ day }) => day >= today)
    .sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit)
    .map(({ entry, day }) => {
      const when = dayName(day, today)
      const what =
        entry.mediaType === 'tv'
          ? [entry.episode ? code(entry.season, entry.episode) : '', entry.subtitle.replace(/^S\d+E\d+\s*/, '')].filter(Boolean).join(' ')
          : entry.mediaType === 'music'
            ? entry.artist || entry.subtitle
            : 'Movie'
      return { key: entry.id, title: entry.title, day: when, isToday: day === today, what, detail: [when, what].filter(Boolean).join(' · '), poster: entry.poster, kind: entry.mediaType, href: entryHref(entry) }
    })
}

// Your requests

export const shownRequests = 5
const open = new Set(['pending', 'approving', 'approved'])

// Open requests first, then settled ones, each keeping the server's newest-first order.
export function myRequests(requests: MediaRequest[] = [], limit = shownRequests) {
  return [...requests.filter((request) => open.has(request.status)), ...requests.filter((request) => !open.has(request.status))].slice(0, limit)
}

// The whole page

// What Home reads of a query: its data, whether it failed, and whether it has answered at all.
type Source<T> = { data: T | undefined; error: unknown; isError: boolean; isPending: boolean }

export type HomeQueries = {
  jellyfin: Source<JellyfinRows>
  explore?: Source<Explore>
  alerts: Source<Alert[]>
  usenet: Source<Job[]>
  torrents: Source<TorrentJob[]>
  policy: Source<TransferPolicy>
  movies: Source<Movie[]>
  series: Source<Series[]>
  comingUp: Source<CalendarView>
  requests: Source<RequestList>
}

// One section: the rows from the sources that loaded so far, the first failure beside them, and whether any is still loading.
export type Part<T> = { rows: T[]; error?: unknown; loading: boolean }

// Data the account may read now and the query has not since failed on; a disabled query still holds what it loaded before.
const usable = <T>(allowed: boolean, source: Source<T> | undefined) => (allowed && source && !source.isError ? source.data : undefined)

function part<T>(allowed: boolean, sources: Source<unknown>[], rows: () => T[]): Part<T> {
  if (!allowed) return { rows: [], loading: false }
  return { rows: rows(), error: sources.find((source) => source.isError)?.error, loading: sources.some((source) => source.isPending) }
}

// Top spotlight candidate for Home's billboard: Explore trending with a backdrop first, else Continue watching, else Recently added.
export type Spotlight =
  | { kind: 'explore'; card: ExploreCard; rowTitle: string }
  | { kind: 'resume'; item: JellyfinItem }
  | { kind: 'recent'; card: RecentCard }

function pickSpotlight(rows: ExploreRow[], continueWatching: JellyfinItem[], recent: RecentCard[]): Spotlight | null {
  const firstRow = rows.find((row) => row.cards.length > 0)
  const featured = firstRow?.cards.find((card) => Boolean(card.backdrop)) ?? firstRow?.cards[0]
  if (featured && firstRow) return { kind: 'explore', card: featured, rowTitle: firstRow.title }
  if (continueWatching[0]) return { kind: 'resume', item: continueWatching[0] }
  if (recent[0]) return { kind: 'recent', card: recent[0] }
  return null
}

// 503 means TMDB/metadata proxy is not configured yet (setup, not a load failure).
const isExploreFailure = (error: unknown) => !(error instanceof ApiError && error.status === 503)

// Everything Home shows, from only what the account may read now; nothing is true only when every section answered empty.
export function homeView(sections: Sections, queries: HomeQueries, today: string, chooseRelease = false) {
  const { downloads, recent } = sections
  const jobs = usable(downloads, queries.usenet)
  const torrents = usable(downloads, queries.torrents)
  const effective = usable(downloads, queries.policy)?.effective
  const jellyfin = usable(sections.jellyfin, queries.jellyfin)
  const loadedMovies = usable(recent, queries.movies)
  const loadedSeries = usable(recent, queries.series)
  const moviePosters = new Map((loadedMovies ?? []).map((item) => [item.id, item.metadata.poster]))
  const seriesPosters = new Map((loadedSeries ?? []).map((item) => [item.id, item.metadata.poster]))
  const withImage = (item: JellyfinItem): JellyfinItem => {
    if (item.image || !item.libraryId) return item
    const fallback = item.mediaType === 'movie' ? moviePosters.get(item.libraryId) : seriesPosters.get(item.libraryId)
    return fallback ? { ...item, image: fallback } : item
  }
  const exploreRows = usable(recent, queries.explore)?.rows.filter((row) => row.cards.length > 0) ?? []
  const exploreLoading = Boolean(recent && queries.explore?.isPending)
  const exploreError = recent && queries.explore?.isError && isExploreFailure(queries.explore.error) ? queries.explore.error : undefined
  const continueWatching = (jellyfin?.continueWatching ?? []).map(withImage)
  const nextUp = (jellyfin?.nextUp ?? []).map(withImage)
  const recentPart = part(recent, [queries.movies, queries.series], () => recentlyAdded(loadedMovies, loadedSeries))
  const view = {
    continueWatching,
    nextUp,
    explore: exploreRows[0] ?? null,
    exploreLoading,
    exploreError,
    spotlight: pickSpotlight(exploreRows, continueWatching, recentPart.rows),
    attention: attentionItems({ alerts: usable(sections.alerts, queries.alerts), jobs, torrents, diskHold: effective?.held ? effective.reason : undefined, downloads, chooseRelease: sections.recent && chooseRelease }),
    alertsError: sections.alerts && queries.alerts.isError ? queries.alerts.error : undefined,
    // The policy says whether transfers are paused or held, so its failure is the section's too.
    transfers: part(downloads, [queries.usenet, queries.torrents, queries.policy], () => activeTransfers(jobs, torrents, effective?.paused)),
    recent: recentPart,
    comingUp: part(sections.comingUp, [queries.comingUp], () => comingUp(usable(sections.comingUp, queries.comingUp)?.entries, today)),
    requests: part(sections.requests, [queries.requests], () => myRequests(usable(sections.requests, queries.requests)?.requests)),
  }
  const parts = [view.transfers, view.recent, view.comingUp, view.requests]
  const nothing =
    !(sections.jellyfin && queries.jellyfin.isPending) &&
    !(sections.alerts && (queries.alerts.isPending || queries.alerts.isError)) &&
    !view.exploreLoading &&
    !view.exploreError &&
    parts.every((section) => !section.loading && !section.error && section.rows.length === 0) &&
    [view.continueWatching, view.nextUp, view.attention].every((list) => list.length === 0) &&
    view.explore === null
  return { ...view, nothing }
}
