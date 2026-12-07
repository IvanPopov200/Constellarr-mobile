import type { Href } from 'expo-router'

import type { Job, JobLink, TorrentJob } from '@/api/downloads'
import type { Transfer as Progress } from '@/api/events'
import { routes } from '@/ui/routes'
import { statuses, type Status } from '@/ui/status'

// active: working, waiting, paused, or seeding; attention: a failure someone should look at; finished: history.
export type Group = 'active' | 'attention' | 'finished'

// One Usenet job or torrent in the shape the queue shows.
export type Transfer = {
  id: string
  protocol: 'usenet' | 'torrent'
  // What it is for: the library item with its episodes, or the release name when added by hand.
  title: string
  release: string
  link?: JobLink
  status: Status
  group: Group
  // 0–100 while in the queue, null once finished, so the bar never appears or vanishes mid-row.
  percent: number | null
  bytesDone: number
  bytesTotal: number
  bytesPerSecond: number
  remainingSeconds: number | null
  error?: string
  addedAt: string
  finishedAt: string
  // What downloads.write may do to it now, in the order the detail screen offers them.
  actions: Action[]
}

// reimport prepares a seeding torrent's files for the library again; dismiss clears a Usenet failure; delete removes a torrent with its files.
export type Action = 'pause' | 'resume' | 'retry' | 'reimport' | 'cancel' | 'dismiss' | 'remove' | 'delete'

export function jobActions(job: Job): Action[] {
  const live = job.status !== 'completed' && job.status !== 'failed' && job.status !== 'cancelled'
  const failed = job.status === 'failed' && !job.replaced
  return [
    job.status === 'paused' && 'resume',
    live && job.status !== 'paused' && 'pause',
    (failed || job.status === 'cancelled') && 'retry',
    live && 'cancel',
    failed && 'dismiss',
  ].filter((action): action is Action => action !== false)
}

export function torrentActions(job: TorrentJob): Action[] {
  const extracting = job.processing?.state === 'pending' || job.processing?.state === 'running'
  const done = (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') && !extracting
  const importFailed = job.processing?.state === 'failed'
  // The server retries a seeding torrent's extraction while it keeps seeding; anything else goes back into the queue.
  const reimport = importFailed && job.status === 'seeding'
  const stopped = job.status === 'failed' || job.status === 'cancelled' || (importFailed && !reimport)
  return [
    job.status === 'paused' && 'resume',
    !done && job.status !== 'paused' && 'pause',
    stopped && 'retry',
    reimport && 'reimport',
    !done && job.status !== 'seeding' && 'cancel',
    (done || job.status === 'seeding') && 'remove',
    (done || job.status === 'seeding') && 'delete',
  ].filter((action): action is Action => action !== false)
}

const stage = (label: string, live = false): Status => (live ? { label, tone: 'signal', live } : { label, tone: 'neutral' })

const held = stage('Held')
const queued = stage('Queued')
const finished = stage('Finished')
const seeding = stage('Seeding')
const cancelled: Status = { label: 'Cancelled', tone: 'faint' }
const importFailed = 'The library could not import this download.'

// Server errors are lower-case Go errors, and the repair stage's end in advice that only fits beside a Retry button.
export function sentence(text: string) {
  const trimmed = text.replace(/; retry the download$/i, '')
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

const code = (season: number, episode: number) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`

// "Heat", "The Show · S01E02", "The Show · S01E02–E04", "The Show · 5 episodes", "Artist – Album".
export function linkLabel(link: JobLink) {
  if (link.mediaType === 'music') return link.artist ? `${link.artist} – ${link.title}` : link.title
  const episodes = link.episodes ?? []
  if (link.mediaType === 'movie' || episodes.length === 0) return link.title
  const [first, last] = [episodes[0], episodes[episodes.length - 1]]
  if (episodes.length === 1) return `${link.title} · ${code(first.season, first.episode)}`
  const run = first.season === last.season && last.episode - first.episode === episodes.length - 1
  return `${link.title} · ${run ? `${code(first.season, first.episode)}–E${String(last.episode).padStart(2, '0')}` : `${episodes.length} episodes`}`
}

export function linkHref(link: JobLink): Href {
  if (link.mediaType === 'music') return routes.album(link.libraryId)
  return link.mediaType === 'movie' ? routes.movie(link.libraryId) : routes.series(link.libraryId)
}

const percentOf = (done: number, total: number) => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0)

// A finished transfer still owes the library its import; that import is part of the queue until it lands.
function finishedStage(link: JobLink | undefined): { status: Status; group: Group; error?: string } {
  if (link?.import === 'pending') return { status: statuses.importing, group: 'active' }
  if (link?.import === 'failed') return { status: statuses.failed(importFailed), group: 'attention', error: importFailed }
  return { status: finished, group: 'finished' }
}

// paused is the queue-wide pause or the disk-space hold, which keeps waiting and running work from moving.
export function fromJob(job: Job, paused: boolean): Transfer {
  const remaining = job.bytesTotal - job.bytesDone
  const base = {
    id: job.id,
    protocol: 'usenet' as const,
    title: job.link ? linkLabel(job.link) : job.title,
    release: job.title,
    link: job.link,
    bytesDone: job.bytesDone,
    bytesTotal: job.bytesTotal,
    bytesPerSecond: job.bytesPerSecond,
    remainingSeconds: job.status === 'downloading' && job.bytesPerSecond > 0 && remaining > 0 ? remaining / job.bytesPerSecond : null,
    error: job.error ? sentence(job.error) : undefined,
    addedAt: job.createdAt,
    finishedAt: job.finishedAt ?? job.updatedAt,
    actions: jobActions(job),
  }
  const percent = job.bytesTotal > 0 ? percentOf(job.bytesDone, job.bytesTotal) : percentOf(job.segmentsDone, job.segmentsTotal)
  const active = (status: Status) => ({ ...base, status, group: 'active' as const, percent })
  if (paused && (job.status === 'queued' || job.status === 'downloading')) return active(held)
  switch (job.status) {
    case 'queued':
      return active(queued)
    case 'downloading':
      return active(statuses.downloading(percent))
    case 'verifying':
    case 'repairing':
    case 'extracting':
      return active(stage(job.status.charAt(0).toUpperCase() + job.status.slice(1), true))
    case 'paused':
      return active(stage(job.pauseReason === 'manual' ? 'Paused by you' : 'Paused'))
    case 'cancelled':
      return { ...base, status: cancelled, group: 'finished', percent: null }
    case 'failed':
      // A newer grab for the same item speaks for it now.
      return job.replaced
        ? { ...base, status: { label: 'Failed', tone: 'faint' }, group: 'finished', percent: null }
        : { ...base, status: statuses.failed(base.error), group: 'attention', percent: null }
    case 'completed': {
      const next = finishedStage(job.link)
      return { ...base, ...next, error: next.error ?? base.error, percent: next.group === 'active' ? 100 : null }
    }
  }
}

export function fromTorrent(job: TorrentJob, paused: boolean): Transfer {
  const name = job.title || job.name || job.infoHash
  const error = job.processing?.state === 'failed' ? sentence(job.processing.error || 'The download could not be prepared for import.') : job.error ? sentence(job.error) : undefined
  const base = {
    id: job.id,
    protocol: 'torrent' as const,
    title: job.link ? linkLabel(job.link) : name,
    release: job.name || name,
    link: job.link,
    bytesDone: job.bytesDone,
    bytesTotal: job.bytesTotal,
    bytesPerSecond: job.downloadRate,
    remainingSeconds: job.status === 'downloading' && job.etaSeconds > 0 ? job.etaSeconds : null,
    error,
    addedAt: job.addedAt,
    finishedAt: job.completedAt ?? job.updatedAt,
    actions: torrentActions(job),
  }
  const percent = job.status === 'completed' || job.status === 'seeding' ? 100 : job.bytesTotal > 0 ? percentOf(job.bytesDone, job.bytesTotal) : percentOf(job.piecesDone, job.piecesTotal)
  const active = (status: Status) => ({ ...base, status, group: 'active' as const, percent })
  const processing = job.processing?.state
  if (processing === 'pending' || processing === 'running') return active(stage('Extracting', true))
  if (processing === 'failed') return { ...base, status: statuses.failed(error), group: 'attention', percent: null }
  if (paused && (job.status === 'queued' || job.status === 'downloading')) return active(held)
  switch (job.status) {
    case 'queued':
      return active(queued)
    case 'metadata':
      return active(stage('Finding metadata', true))
    case 'checking':
      return active(stage('Checking', true))
    case 'downloading':
      return active(statuses.downloading(percent))
    case 'paused':
      return active(stage('Paused'))
    case 'seeding': {
      // Still sharing, so it stays in the queue, but the library may already be importing it.
      const next = finishedStage(job.link)
      return next.group === 'finished' ? active(seeding) : { ...base, ...next, error: next.error ?? error, percent: next.group === 'active' ? 100 : null }
    }
    case 'cancelled':
      return { ...base, status: cancelled, group: 'finished', percent: null }
    case 'failed':
      return { ...base, status: statuses.failed(error), group: 'attention', percent: null }
    case 'completed': {
      const next = finishedStage(job.link)
      return { ...base, ...next, error: next.error ?? error, percent: next.group === 'active' ? 100 : null }
    }
  }
}

export const shownHistory = 25

const byId = (a: Transfer, b: Transfer) => a.id.localeCompare(b.id)
const time = (iso: string) => Date.parse(iso) || 0

// The queue keeps its order as rows pause and resume, so nothing jumps; failures and history show the latest first.
export function buildQueue(jobs: Job[] = [], torrents: TorrentJob[] = [], paused = false) {
  const all = [...jobs.map((job) => fromJob(job, paused)), ...torrents.map((job) => fromTorrent(job, paused))]
  const pick = (group: Group) => all.filter((transfer) => transfer.group === group)
  const latest = (a: Transfer, b: Transfer) => time(b.finishedAt) - time(a.finishedAt) || byId(a, b)
  return {
    active: pick('active').sort((a, b) => time(a.addedAt) - time(b.addedAt) || byId(a, b)),
    attention: pick('attention').sort(latest),
    finished: pick('finished').sort(latest).slice(0, shownHistory),
  }
}

// Moves one row's figures from a progress event; undefined means the row is unknown or has no size yet, so reload the list.
function patch<T extends { id: string; bytesTotal: number }>(rows: T[], id: string, change: (row: T) => Partial<T>) {
  const index = rows.findIndex((row) => row.id === id)
  if (index === -1 || rows[index].bytesTotal <= 0) return undefined
  const next = [...rows]
  next[index] = { ...rows[index], ...change(rows[index]) }
  return next
}

const doneBytes = (total: number, percent: number) => Math.min(total, Math.max(0, Math.round((total * percent) / 100)))

export const patchJobs = (jobs: Job[], progress: Progress) =>
  patch(jobs, progress.id, (job) => ({ bytesDone: doneBytes(job.bytesTotal, progress.percent), bytesPerSecond: progress.bytesPerSecond }))

export const patchTorrents = (torrents: TorrentJob[], progress: Progress) =>
  patch(torrents, progress.id, (job) => ({ bytesDone: doneBytes(job.bytesTotal, progress.percent), downloadRate: progress.bytesPerSecond, etaSeconds: progress.remainingSeconds }))

// Progress heard while a list loaded may be newer than the response; it applies only to a row still in that state and behind it.
export function replayProgress<T extends Job | TorrentJob>(rows: T[], heard: Iterable<Progress>, apply: (rows: T[], progress: Progress) => T[] | undefined) {
  let next = rows
  for (const progress of heard) {
    const row = next.find((item) => item.id === progress.id)
    if (row?.status === progress.state && row.bytesDone < doneBytes(row.bytesTotal, progress.percent)) next = apply(next, progress) ?? next
  }
  return next
}
