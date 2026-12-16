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

export type TorrentPeer = { address: string; client?: string; direction: 'incoming' | 'outgoing'; progress: number }

export type TorrentDetail = { job: TorrentJob; peers: TorrentPeer[]; extracted?: TorrentFile[] }

export type TransferPolicy = {
  effective: {
    paused: boolean
    // Why transfers are held or limited, e.g. "Paused by you" or "3.1 GB free, needs 8.4 GB".
    reason: string
    limitBytesPerSecond: number
    nextChange?: string
    // Waiting for disk space rather than paused by a person or the schedule.
    held?: boolean
  }
}

export type DownloadStorage = { directory: string; freeBytes: number; totalBytes: number; usedBytes: number; reserveBytes: number; retentionHours: number; hold?: string }

// Every unfinished job comes back on each call, plus this many of the latest finished ones.
export const historyLimit = 25

const torrent = (id: string) => `/torrents/${encodeURIComponent(id)}`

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

export const getPolicy = (client: ApiClient, signal?: AbortSignal) => client.get<TransferPolicy>('/downloads/policy', { signal })

// Needs settings.read.
export const getStorage = (client: ApiClient, signal?: AbortSignal) => client.get<DownloadStorage>('/downloads/storage', { signal })
