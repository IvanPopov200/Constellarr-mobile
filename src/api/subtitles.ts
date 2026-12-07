import type { ApiClient } from '@/api/client'
import { list } from '@/api/movies'

// Mirrors backend/internal/subtitles/types.go and frontend/src/lib/subtitles-api.ts.

export type VideoKind = 'movie' | 'episode'

export type Sidecar = { path: string; language: string; format: string; forced: boolean; hi: boolean; source: string; size: number; updatedAt: string }

// status is wanted, satisfied, cutoff, or ignored.
export type Wanted = { language: string; forced: boolean; hi: boolean; status: string; attempts: number; lastAttemptAt: string | null; nextAttemptAt: string | null; error: string }

// video is the file the server probes and writes subtitles beside: the largest copy, not necessarily the one that plays.
export type SubtitleDetail = { video: { rootId: string; path: string }; sidecars: Sidecar[]; wanted: Wanted[]; profileId: string; monitored: boolean }

// status is queued, running, done, failed, or cancelled; error says why a provider download failed.
export type SubtitleJob = { id: string; status: string; error: string }

export const finished = (job: Pick<SubtitleJob, 'status'>) => ['done', 'failed', 'cancelled'].includes(job.status)

export type SubtitleResult = {
  providerId: string
  providerName: string
  fileId: string
  language: string
  format: string
  forced: boolean
  hi: boolean
  downloads: number
  release: string
  fileName: string
  score: number
}

// Audio and subtitle streams inside the video file, as ffprobe reports them.
export type Stream = { index: number; type: 'audio' | 'subtitle'; codec: string; language: string; title: string; forced: boolean; hi: boolean; default: boolean; channels?: number }

const path = (kind: VideoKind, id: string, suffix = '') => `/subtitles/${kind}/${encodeURIComponent(id)}${suffix}`

export async function subtitleDetail(client: ApiClient, kind: VideoKind, id: string, signal?: AbortSignal): Promise<SubtitleDetail> {
  const detail = await client.get<SubtitleDetail>(path(kind, id), { signal })
  return { ...detail, sidecars: list(detail.sidecars), wanted: list(detail.wanted) }
}

export const videoStreams = async (client: ApiClient, kind: VideoKind, id: string, signal?: AbortSignal) => list(await client.get<Stream[] | null>(path(kind, id, '/streams'), { signal }))

// No languages: the server searches for the ones this video's profile wants.
export async function searchSubtitles(client: ApiClient, kind: VideoKind, id: string) {
  const outcome = await client.post<{ results: SubtitleResult[] | null; warnings: string[] | null }>(path(kind, id, '/search'))
  return { results: list(outcome.results), warnings: list(outcome.warnings) }
}

// Queues the download; the job says later whether the provider delivered.
export const downloadSubtitle = (client: ApiClient, kind: VideoKind, id: string, result: SubtitleResult) =>
  client.post<SubtitleJob>(path(kind, id, '/download'), { providerId: result.providerId, fileId: result.fileId, language: result.language, forced: result.forced, hi: result.hi, fileName: result.fileName })

export const subtitleJob = (client: ApiClient, id: string, signal?: AbortSignal) => client.get<SubtitleJob>(`/subtitles/jobs/${encodeURIComponent(id)}`, { signal })
