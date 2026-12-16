import { ApiError, type ApiClient } from '@/api/client'
import type { Permissions } from '@/api/discovery'

export type RequestStatus = 'pending' | 'approving' | 'approved' | 'rejected' | 'cancelled' | 'available'

// The approver's saved choices, which a retried approval keeps unless it names new ones.
export type ApprovalState = { profileId?: string; rootId?: string; monitored: boolean; monitorMode?: string; manual?: boolean }

// How an approved request is getting into the library; progress is a fraction 0–1. Phases: searching, downloading,
// importing, paused, cancelled, failed, unmonitored, removed, available, and approving or failed while not yet approved.
export type Delivery = {
  phase: string
  available: boolean
  progress?: number
  done?: number
  total?: number
  message?: string
  attempts?: number
  approval?: ApprovalState
}

export type MediaRequest = {
  id: string
  userId: string
  userName: string
  mediaType: 'movie' | 'tv' | 'music'
  provider: string
  // An IMDb ID for movies and series.
  providerId: string
  title: string
  year: number
  poster: string
  status: RequestStatus
  message: string
  decisionNote: string
  decidedBy: string
  decidedByName: string
  decidedAt: string | null
  libraryId: string
  seasons?: number[]
  deferredSeasons?: number[]
  delivery: Delivery
  createdAt: string
  updatedAt: string
}

export type RequestEvent = { id: number; actor: string; actorName: string; action: string; fromStatus: string; toStatus: string; message: string; createdAt: string }

export type RequestComment = { id: number; userId: string; userName: string; body: string; createdAt: string }

export type RequestList = { requests: MediaRequest[]; canApprove: boolean; permissions: Permissions }

export type RequestDetail = { request: MediaRequest; comments: RequestComment[]; events: RequestEvent[]; canApprove: boolean; permissions: Permissions }

export type RequestFilter = { status?: RequestStatus | readonly RequestStatus[]; type?: 'movie' | 'tv' | 'music'; provider?: string; user?: string; limit?: number; offset?: number; sort?: 'updated' }

const list = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

// Newest first, as the server orders them; it answers 100 by default and 200 at most.
export const listRequests = async (client: ApiClient, filter: RequestFilter = {}, signal?: AbortSignal): Promise<RequestList> => {
  const status = typeof filter.status === 'string' ? filter.status : filter.status?.join(',')
  const answer = await client.get<RequestList>('/requests', { query: { ...filter, status }, signal })
  return { ...answer, requests: list(answer.requests) }
}

export const getRequest = async (client: ApiClient, id: string, signal?: AbortSignal): Promise<RequestDetail> => {
  const detail = await client.get<RequestDetail>(`/requests/${encodeURIComponent(id)}`, { signal })
  return { ...detail, comments: list(detail.comments), events: list(detail.events) }
}

const path = (id: string, action: string) => `/requests/${encodeURIComponent(id)}/${action}`

// A request may have grown or another approver may have saved different choices during confirmation.
export async function approveRequest(client: ApiClient, request: MediaRequest, manual = false) {
  const { request: current } = await getRequest(client, request.id)
  if (current.status !== request.status || JSON.stringify(current.seasons ?? []) !== JSON.stringify(request.seasons ?? []) ||
      JSON.stringify(current.delivery.approval) !== JSON.stringify(request.delivery.approval)) {
    throw new ApiError('invalid', 'The request changed. Review it before approving again.', 409)
  }
  return client.post<MediaRequest>(path(request.id, 'approve'), manual ? { search: 'manual' } : {})
}

// The server refuses a decline without a reason.
export const declineRequest = (client: ApiClient, id: string, reason: string) => client.post<MediaRequest>(path(id, 'reject'), { reason: reason.trim() })

export const commentOnRequest = (client: ApiClient, id: string, body: string) => client.post<RequestComment>(path(id, 'comments'), { body: body.trim() })

export type AlbumResult = {
  musicBrainzId: string
  title: string
  artistName: string
  year: number
  type?: string
  inLibrary?: boolean
}

// /music/discover returns separate title and artistName; /requests/discover joins them, which MusicBrainz approval rejects.
export const findAlbums = async (client: ApiClient, q: string, signal?: AbortSignal) =>
  list((await client.get<{ albums: AlbumResult[] | null }>('/music/discover', { query: { q: q.trim() }, signal })).albums)

export const requestAlbum = (client: ApiClient, album: AlbumResult) =>
  client.post<MediaRequest>('/requests', { mediaType: 'music', provider: 'music', providerId: album.musicBrainzId, title: album.title, year: album.year })
