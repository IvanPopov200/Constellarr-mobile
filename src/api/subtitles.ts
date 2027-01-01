import type { ApiClient } from '@/api/client'
import { list } from '@/api/movies'

// Mirrors backend/internal/subtitles/types.go and frontend/src/lib/subtitles-api.ts.

export type VideoKind = 'movie' | 'episode'

// fileId names the provider file a download came from.
export type Sidecar = { path: string; language: string; format: string; forced: boolean; hi: boolean; source: string; size: number; updatedAt: string; fileId?: string }

// status is wanted, satisfied, cutoff, or ignored.
export type Wanted = { language: string; forced: boolean; hi: boolean; status: string; attempts: number; lastAttemptAt: string | null; nextAttemptAt: string | null; error: string }

// video is the file the server probes and writes subtitles beside: the largest copy, not necessarily the one that plays.
export type SubtitleDetail = {
  video: { rootId: string; path: string }
  sidecars: Sidecar[]
  wanted: Wanted[]
  profileId: string
  monitored: boolean
  outputs: { id: string; language: string; status: string; detail: string }[]
  history: { id: number; action: string; language: string; message: string; createdAt: string }[]
}

export type SubtitleJob = {
  id: string
  kind: string
  videoKind: VideoKind
  videoId: string
  language: string
  status: string
  progress: number
  detail: string
  error: string
  updatedAt: string
}

// Audio and subtitle streams inside the video file, as ffprobe reports them.
export type Stream = { index: number; type: 'audio' | 'subtitle'; codec: string; language: string; title: string; forced: boolean; hi: boolean; default: boolean; channels?: number }

const path = (kind: VideoKind, id: string, suffix = '') => `/subtitles/${kind}/${encodeURIComponent(id)}${suffix}`

export async function subtitleDetail(client: ApiClient, kind: VideoKind, id: string, signal?: AbortSignal): Promise<SubtitleDetail> {
  const detail = await client.get<SubtitleDetail>(path(kind, id), { signal })
  return { ...detail, sidecars: list(detail.sidecars), wanted: list(detail.wanted), outputs: list(detail.outputs), history: list(detail.history) }
}

// Needs subtitles.write; servers before v0.1.0-alpha.20 recycle the file instead of erasing it (erasesFiles).
export const deleteSubtitle = (client: ApiClient, kind: VideoKind, id: string, file: string) => client.delete<unknown>(path(kind, id, '/file'), { query: { path: file } })

export const videoStreams = async (client: ApiClient, kind: VideoKind, id: string, signal?: AbortSignal) => list(await client.get<Stream[] | null>(path(kind, id, '/streams'), { signal }))

// One list shared by all open titles. Never fetch the proposed subtitle payload.
export const subtitleJobs = async (client: ApiClient, signal?: AbortSignal) =>
  list(await client.get<SubtitleJob[] | null>('/subtitles/jobs', { query: { limit: 50 }, signal }))
