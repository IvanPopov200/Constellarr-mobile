import type { ExploreCard } from '@/api/discovery'
import type { MediaFile, Movie } from '@/api/movies'
import type { Episode, Series } from '@/api/tv'
import { parseInstant } from '@/ui/format'
import { statuses, type Status } from '@/ui/status'
import { failureText } from '@/ui/transfer-failure'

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
  const missing = series.episodes?.length ? series.episodes.some((episode) => episodeState(episode) === 'missing') : (series.wantedMissing ?? series.missing ?? (series.downloaded < series.total ? series.wanted : 0)) > 0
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
  failed: ({ error }) => statuses.failed(failureText(error) || undefined),
  unmonitored: () => statuses.unmonitored,
}

export const statusFor = (state: State, detail: Detail = {}) => statusOf[state](detail)

export const movieStatus = (movie: Movie) => statusFor(movieState(movie), { progress: movie.progress, date: upcomingDay(releaseDay(movie.metadata.released)), error: movie.error })

export const seriesStatus = (series: Series) => statusFor(seriesState(series), { error: series.error })

export const episodeStatus = (episode: Episode) => statusFor(episodeState(episode), { date: upcomingDay(episode.airDate), error: episode.error })

// An Explore card in the shared status vocabulary, else the caller's own request; null for a title nobody asked for.
export function exploreCardStatus(card: Pick<ExploreCard, 'libraryStatus' | 'progress' | 'requestStatus'>): Status | null {
  switch (card.libraryStatus) {
    case undefined:
    case '':
      break
    case 'available':
      return statuses.downloaded
    case 'cutoff-unmet':
      return statuses.upgradeWanted
    case 'downloading':
    case 'queued':
      return statuses.downloading(card.progress)
    case 'importing':
      return statuses.importing
    case 'paused':
      return statuses.paused
    case 'failed':
    case 'import-failed':
      return statuses.failed()
    case 'unmonitored':
      return statuses.unmonitored
    default:
      return statuses.missing
  }
  if (card.requestStatus === 'approving') return { label: 'Approving', tone: 'signal', live: true }
  if (card.requestStatus === 'rejected') return { label: 'Declined', tone: 'neutral' }
  if (card.requestStatus === 'available') return { label: 'Available', tone: 'success' }
  if (card.requestStatus === 'approved') return { label: 'Approved', tone: 'info' }
  return card.requestStatus === 'pending' ? { label: 'Requested', tone: 'neutral' } : null
}
