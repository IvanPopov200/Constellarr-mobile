import { ApiError, type ApiClient } from '@/api/client'
import type { Permissions } from '@/api/discovery'

// Media requests. Mirrors backend/internal/discovery/types.go and requests.go; a request names a whole title, with no
// seasons yet (Constellarr-backlog#26). Without requests.approve the server returns only the caller's own requests.

export type RequestStatus = 'pending' | 'approving' | 'approved' | 'rejected' | 'cancelled' | 'available'

// The approver's saved choices, which a retried approval keeps unless it names new ones.
export type ApprovalState = { profileId?: string; rootId?: string; monitored: boolean; monitorMode?: string }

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
  delivery: Delivery
  createdAt: string
  updatedAt: string
}

export type RequestEvent = { id: number; actor: string; actorName: string; action: string; fromStatus: string; toStatus: string; message: string; createdAt: string }

export type RequestComment = { id: number; userId: string; userName: string; body: string; createdAt: string }

export type RequestList = { requests: MediaRequest[]; canApprove: boolean; permissions: Permissions }

export type RequestDetail = { request: MediaRequest; comments: RequestComment[]; events: RequestEvent[]; canApprove: boolean; permissions: Permissions }

// Approval choices; empty values keep the server's defaults (first profile and folder, monitored, every episode).
export type ApproveInput = { profileId?: string; rootId?: string; monitored?: boolean; monitorMode?: string; note?: string }

export type RequestFilter = { status?: RequestStatus; type?: 'movie' | 'tv' | 'music'; q?: string; limit?: number }

const list = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

// Newest first, as the server orders them; it answers 100 by default and 200 at most.
export const listRequests = async (client: ApiClient, filter: RequestFilter = {}, signal?: AbortSignal): Promise<RequestList> => {
  const answer = await client.get<RequestList>('/requests', { query: filter, signal })
  return { ...answer, requests: list(answer.requests) }
}

// The server filters by one status at a time, so a group of states reads each and merges them newest first.
export async function listRequestsIn(client: ApiClient, statuses: readonly RequestStatus[], signal?: AbortSignal): Promise<RequestList> {
  const lists = await Promise.all(statuses.map((status) => listRequests(client, { status, limit: 200 }, signal)))
  return { ...lists[0], requests: lists.flatMap((list) => list.requests).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)) }
}

export const getRequest = async (client: ApiClient, id: string, signal?: AbortSignal): Promise<RequestDetail> => {
  const detail = await client.get<RequestDetail>(`/requests/${encodeURIComponent(id)}`, { signal })
  return { ...detail, comments: list(detail.comments), events: list(detail.events) }
}

const path = (id: string, action: string) => `/requests/${encodeURIComponent(id)}/${action}`

// Approves only while the saved approval is still the one the confirmation described: another approver may have saved
// other choices while it was open, and the server keeps those for every field the input leaves out.
export async function approveRequest(client: ApiClient, id: string, input: ApproveInput, described: ApprovalState | undefined) {
  const saved = (await getRequest(client, id)).request.delivery.approval
  if (JSON.stringify(saved) !== JSON.stringify(described)) throw new ApiError('invalid', 'Another approver changed the choices for this request. Check them, then approve again.', 409)
  return client.post<MediaRequest>(path(id, 'approve'), input)
}

// The server refuses a decline without a reason.
export const declineRequest = (client: ApiClient, id: string, reason: string) => client.post<MediaRequest>(path(id, 'reject'), { reason: reason.trim() })

export const commentOnRequest = (client: ApiClient, id: string, body: string) => client.post<RequestComment>(path(id, 'comments'), { body: body.trim() })

// The newest of the caller's requests for one title, matched by IMDb ID, whatever its state.
export function latestRequestFor(requests: MediaRequest[], userId: string | undefined, mediaType: string, imdbId: string | undefined) {
  if (!imdbId || !userId) return undefined
  return requests
    .filter((request) => request.userId === userId && request.mediaType === mediaType && request.providerId.toLowerCase() === imdbId.toLowerCase())
    .reduce<MediaRequest | undefined>((newest, request) => (!newest || Date.parse(request.createdAt) > Date.parse(newest.createdAt) ? request : newest), undefined)
}
