import type { QueryClient } from '@tanstack/react-query'

import type { ApiClient } from '@/api/client'
import { getPolicy, listDownloads, listTorrents, type Job, type TorrentJob } from '@/api/downloads'
import type { ServerEvent, Transfer as Progress } from '@/api/events'

// The transfer lists Downloads and Home share. Usenet changes arrive on the downloads topic and torrent changes on
// torrents, so each list follows its own root; progress events move their figures between loads.
export const transferKeys = {
  usenet: ['downloads', 'queue'] as const,
  torrents: ['torrents', 'queue'] as const,
  policy: ['downloads', 'policy'] as const,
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
  patch(torrents, progress.id, (job) => ({
    bytesDone: doneBytes(job.bytesTotal, progress.percent),
    downloadRate: progress.bytesPerSecond,
    etaSeconds: progress.remainingSeconds,
    uploaded: progress.uploaded ?? job.uploaded,
    ratio: progress.uploaded === undefined ? job.ratio : progress.uploaded / job.bytesTotal,
    uploadRate: progress.uploadBytesPerSecond ?? job.uploadRate,
    peers: progress.peers ?? job.peers,
    seeds: progress.seeds ?? job.seeds,
    seedingElapsedSeconds: progress.seedingSeconds ?? job.seedingElapsedSeconds,
  }))

// Progress heard while a list loaded may be newer than the response; it applies only to a row still in that state and behind it.
export function replayProgress<T extends Job | TorrentJob>(rows: T[], heard: Iterable<Progress>, apply: (rows: T[], progress: Progress) => T[] | undefined) {
  let next = rows
  for (const progress of heard) {
    const row = next.find((item) => item.id === progress.id)
    if (!row || row.status !== progress.state) continue
    const downloaded = doneBytes(row.bytesTotal, progress.percent)
    // A seeding torrent stays at 100% while uploads, rates and peers keep changing.
    const sharing = 'uploaded' in row && progress.uploaded !== undefined && progress.uploaded >= row.uploaded
    if (row.bytesDone < downloaded || (row.bytesDone === downloaded && sharing)) next = apply(next, progress) ?? next
  }
  return next
}

// Progress heard by each list load in flight, replayed onto its response so an answer that started earlier never rolls rows back.
const listening = { downloads: new Set<Map<string, Progress>>(), torrents: new Set<Map<string, Progress>>() }

export async function loadWithProgress<T extends Job | TorrentJob>(topic: Progress['topic'], load: () => Promise<T[]>, apply: (rows: T[], progress: Progress) => T[] | undefined) {
  const heard = new Map<string, Progress>()
  listening[topic].add(heard)
  try {
    return replayProgress(await load(), heard.values(), apply)
  } finally {
    listening[topic].delete(heard)
  }
}

// The query functions for transferKeys, so every screen reading them loads them the same way.
export const transferLoaders = {
  usenet: (client: ApiClient, signal?: AbortSignal) => loadWithProgress('downloads', () => listDownloads(client, signal), patchJobs),
  torrents: (client: ApiClient, signal?: AbortSignal) => loadWithProgress('torrents', () => listTorrents(client, signal), patchTorrents),
  policy: (client: ApiClient, signal?: AbortSignal) => getPolicy(client, signal),
}

// A transfer missing from its list, such as an active torrent older than the server's latest 100, reloads it at most this often.
const unknownReloadMs = 30_000
const reloaded = new Map<string, number>()

// Live figures land in the cached rows; a row the cache does not know yet reloads its list, once per unknownReloadMs
// however many screens apply the same event.
export function applyProgress(queries: QueryClient, event: ServerEvent, now = Date.now()) {
  if (event.topic !== 'progress') return
  const { transfer } = event
  listening[transfer.topic].forEach((heard) => heard.set(transfer.id, transfer))
  const usenet = transfer.topic === 'downloads'
  const key = usenet ? transferKeys.usenet : transferKeys.torrents
  const rows = queries.getQueryData<Job[] | TorrentJob[]>(key)
  // A list whose last load failed, after a 403 say, still holds its old rows; a patch would mark them current again.
  if (!rows || queries.getQueryState(key)?.status === 'error') return
  const next = usenet ? patchJobs(rows as Job[], transfer) : patchTorrents(rows as TorrentJob[], transfer)
  const id = `${transfer.topic}:${transfer.id}`
  if (next) queries.setQueryData(key, next)
  else if (now - (reloaded.get(id) ?? -Infinity) >= unknownReloadMs) {
    reloaded.set(id, now)
    queries.invalidateQueries({ queryKey: key }, { cancelRefetch: false })
  }
}
