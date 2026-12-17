import type { ApiClient } from '@/api/client'

// Usenet jobs (backend/internal/downloads) and torrents (backend/internal/torrents), as the web app reads them in
// frontend/src/lib/api.ts and torrents-api.ts.

export type JobStatus = 'queued' | 'downloading' | 'verifying' | 'repairing' | 'extracting' | 'paused' | 'completed' | 'failed' | 'cancelled'

export type OutputFile = { name: string; size: number; url: string }

// The movie, episodes, or album a transfer was grabbed for.
export type JobLink = {
  mediaType: 'movie' | 'tv' | 'music'
  libraryId: string
  title: string
  artist?: string
  year?: number
  poster?: string
  episodes?: { season: number; episode: number }[]
  // Pending until the library has taken the finished files.
  import: 'pending' | 'imported' | 'failed'
}

export type Job = {
  id: string
  protocol: 'usenet' | 'torrent'
  releaseId: string
  title: string
  status: JobStatus
  pauseReason?: 'manual'
  bytesDone: number
  bytesTotal: number
  segmentsDone: number
  segmentsTotal: number
  missingSegments: number
  // Recent speed while downloading, zero otherwise.
  bytesPerSecond: number
  createdAt: string
  updatedAt: string
  finishedAt?: string
  error?: string
  files: OutputFile[]
  link?: JobLink
  // A failure whose item was grabbed again later, so it no longer needs attention.
  replaced?: boolean
}

export type TorrentStatus = 'queued' | 'metadata' | 'checking' | 'downloading' | 'seeding' | 'paused' | 'completed' | 'failed' | 'cancelled'

export type TorrentFile = { name: string; size: number; done: number; url?: string }

export type SeedLimitOrigin = 'torrent' | 'source' | 'default'

export type TorrentJob = {
  id: string
  infoHash: string
  name: string
  title?: string
  releaseId?: string
  source: 'magnet' | 'file' | 'torznab'
  status: TorrentStatus
  private: boolean
  bytesDone: number
  bytesTotal: number
  uploaded: number
  downloadRate: number
  uploadRate: number
  ratio: number
  peers: number
  seeds: number
  piecesDone: number
  piecesTotal: number
  etaSeconds: number
  // Effective seed limits: private torrents need both, public ones stop at either; zero means no limit.
  seedRatioLimit: number
  seedTimeLimitMinutes: number
  seedRule: 'both' | 'either'
  seedRatioFrom?: SeedLimitOrigin
  seedTimeFrom?: SeedLimitOrigin
  seedingElapsedSeconds: number
  addedAt: string
  updatedAt: string
  completedAt?: string
  error?: string
  files: TorrentFile[]
  processing?: { state: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'; error?: string }
  // Servers before native torrent links only include this in the downloads list.
  link?: JobLink
}

// An omitted limit stays as it is; null follows the torrent's source and then the defaults.
export type TorrentLimits = { seedRatioLimit?: number | null; seedTimeLimitMinutes?: number | null }

export type TorrentPeer = { address: string; client?: string; direction: 'incoming' | 'outgoing'; progress: number }

export type TorrentDetail = { job: TorrentJob; peers: TorrentPeer[]; extracted?: TorrentFile[] }

export type DownloadLimitMode = 'unlimited' | 'kbps' | 'percent'

// Limit caps transfer speed; kbps is KiB/s and percent is of the entered connection speed.
export type DownloadLimit = { mode: DownloadLimitMode; value: number }

export type DownloadWindowAction = 'full' | 'limited' | 'paused'

export type DownloadWindow = {
  id: string
  name: string
  days: number[]
  start: string
  end: string
  action: DownloadWindowAction
  limit: DownloadLimit
}

export type OutsideSchedule = 'normal' | 'paused'

export type TransferPolicyConfig = {
  paused: boolean
  timezone: string
  connectionMbps: number
  limit: DownloadLimit
  scheduleEnabled: boolean
  outsideSchedule: OutsideSchedule
  windows: DownloadWindow[]
}

export type TransferPolicyEffective = {
  paused: boolean
  // Why transfers are held or limited, e.g. "paused manually" or "3.1 GB free, needs 8.4 GB".
  reason: string
  limitBytesPerSecond: number
  nextChange?: string
  // Waiting for disk space rather than paused by a person or the schedule.
  held?: boolean
}

export type TransferPolicy = {
  config: TransferPolicyConfig
  effective: TransferPolicyEffective
}

export type DownloadStorage = { directory: string; freeBytes: number; totalBytes: number; usedBytes: number; reserveBytes: number; retentionHours: number; hold?: string }

// Every unfinished job comes back on each call, plus this many of the latest finished ones.
export const historyLimit = 25

const download = (id: string) => `/downloads/${encodeURIComponent(id)}`
const torrent = (id: string) => `/torrents/${encodeURIComponent(id)}`

type RawPolicy = Omit<TransferPolicy, 'config'> & {
  config: Omit<TransferPolicyConfig, 'windows'> & { windows: (Omit<DownloadWindow, 'days'> & { days: number[] | null })[] | null }
}

function normalizePolicy(policy: RawPolicy): TransferPolicy {
  return {
    ...policy,
    config: {
      ...policy.config,
      windows: (policy.config.windows ?? []).map((window) => ({
        ...window,
        days: Array.isArray(window.days) ? window.days : [],
      })),
    },
  }
}

export const listDownloads = (client: ApiClient, signal?: AbortSignal) => client.get<Job[]>('/downloads', { query: { protocol: 'usenet', limit: historyLimit }, signal })

// Torrents with the library item each was grabbed for, when the library grabbed it.
export async function listTorrents(client: ApiClient, signal?: AbortSignal) {
  const { jobs } = await client.get<{ jobs: TorrentJob[] }>('/torrents', { signal })
  if (!jobs?.length) return []
  if (jobs.some((item) => item.link) || !jobs.some((item) => item.releaseId)) return jobs
  const grabbed = await client.get<Job[]>('/downloads', { query: { protocol: 'torrent', limit: 100 }, signal })
  const links = new Map(grabbed.flatMap((item) => (item.link ? [[item.id, item.link] as const] : [])))
  return jobs.map((item) => (links.has(item.id) ? { ...item, link: links.get(item.id) } : item))
}

export const getTorrent = async (client: ApiClient, id: string, signal?: AbortSignal): Promise<TorrentDetail> => {
  const detail = await client.get<TorrentDetail>(torrent(id), { signal })
  return { ...detail, peers: Array.isArray(detail.peers) ? detail.peers : [] }
}

export const getPolicy = async (client: ApiClient, signal?: AbortSignal) => normalizePolicy(await client.get<RawPolicy>('/downloads/policy', { signal }))

// Needs settings.write.
export const savePolicy = async (client: ApiClient, config: TransferPolicyConfig) => normalizePolicy(await client.put<RawPolicy>('/downloads/policy', config))

// Needs downloads.write.
export const pauseAllDownloads = async (client: ApiClient) => normalizePolicy(await client.post<RawPolicy>('/downloads/pause'))
export const resumeAllDownloads = async (client: ApiClient) => normalizePolicy(await client.post<RawPolicy>('/downloads/resume'))

export const pauseDownload = (client: ApiClient, id: string) => client.post<Job>(`${download(id)}/pause`)
export const resumeDownload = (client: ApiClient, id: string) => client.post<Job>(`${download(id)}/resume`)
export const cancelDownload = (client: ApiClient, id: string) => client.post<Job>(`${download(id)}/cancel`)
export const rejectDownload = (client: ApiClient, id: string) => client.post<Job>(`${download(id)}/reject`)
export const retryDownload = (client: ApiClient, id: string) => client.post<Job>(`${download(id)}/retry`)

export const pauseTorrent = (client: ApiClient, id: string) => client.post<TorrentJob>(`${torrent(id)}/pause`)
export const resumeTorrent = (client: ApiClient, id: string) => client.post<TorrentJob>(`${torrent(id)}/resume`)
export const cancelTorrent = (client: ApiClient, id: string) => client.post<TorrentJob>(`${torrent(id)}/cancel`)
export const rejectTorrent = (client: ApiClient, id: string) => client.post<TorrentJob>(`${torrent(id)}/reject`)
export const recheckTorrent = (client: ApiClient, id: string) => client.post<TorrentJob>(`${torrent(id)}/recheck`)
export const setTorrentLimits = (client: ApiClient, id: string, limits: TorrentLimits) => client.put<TorrentJob>(`${torrent(id)}/limits`, limits)
export const removeTorrent = (client: ApiClient, id: string, files: boolean) => client.delete<{ id: string; filesRemoved: boolean }>(torrent(id), { query: { files } })

// Needs settings.read.
export const getStorage = (client: ApiClient, signal?: AbortSignal) => client.get<DownloadStorage>('/downloads/storage', { signal })
