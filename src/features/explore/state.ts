import type { Href } from 'expo-router'

import type { Permission } from '@/api/auth'
import { ApiError } from '@/api/client'
import type { ExploreCard } from '@/api/discovery'
import type { MediaRequest, RequestStatus } from '@/api/requests'
import { routes } from '@/ui/routes'
import { exploreCardStatus } from '@/ui/title-status'

// A request's state and Explore card state are shared with Home.
export { requestState, type RequestState } from '@/ui/request-status'
export const cardStatus = exploreCardStatus

export function requestLibraryHref(request: Pick<MediaRequest, 'mediaType' | 'libraryId' | 'delivery'>): Href | undefined {
  if (!request.libraryId || request.delivery.phase === 'removed') return undefined
  if (request.mediaType === 'movie') return routes.movie(request.libraryId)
  return request.mediaType === 'tv' ? routes.series(request.libraryId) : routes.album(request.libraryId)
}

// What an approver may do now: approve while pending or retrying; the server declines only pending requests.
export const decisions = (status: RequestStatus) => ({ approve: status === 'pending' || status === 'approving', decline: status === 'pending' })

// Who last decided, named by where the request is now: an approval still running or sent back to review is not one yet.
export function decisionLabel(status: RequestStatus) {
  if (status === 'rejected') return 'Declined by'
  if (status === 'approved' || status === 'available') return 'Approved by'
  return status === 'approving' ? 'Approval started by' : 'Approval tried by'
}

// Explore answers 503 when the server has neither the metadata proxy nor a TMDB key; that is setup, not a failure.
export const notSetUp = (error: unknown) => (error instanceof ApiError && error.status === 503 ? error.message : undefined)

// People by name, the signed-in account as You; the server names deleted and unknown accounts itself.
export const requesterName = (person: { userId: string; userName: string }, me?: string) => (person.userId === me ? 'You' : person.userName || 'Unknown user')

// The groups of the administrator's Requests list and the request states each reads from the server.
export const requestGroups = {
  all: [],
  review: ['pending', 'approving'],
  approved: ['approved'],
  available: ['available'],
  declined: ['rejected', 'cancelled'],
} as const satisfies Record<string, readonly RequestStatus[]>
export type RequestGroup = keyof typeof requestGroups

export const activeRequest = (card: Pick<ExploreCard, 'requestId' | 'requestStatus'>) =>
  !!card.requestId && card.requestStatus !== 'rejected' && card.requestStatus !== 'cancelled'

export function canRequest(card: ExploreCard, can: (permission: Permission) => boolean) {
  if (!can('requests.write') || card.requestStatus === 'approving') return false
  if (activeRequest(card)) return card.mediaType === 'tv' && !!card.requestSeasons?.length
  return !card.libraryId || (card.mediaType === 'tv' && card.libraryStatus !== 'available')
}

export function seasonScope(seasons?: number[]) {
  if (!seasons?.length) return 'Whole series'
  return seasons.length === 1 ? `Season ${seasons[0]}` : `Seasons ${seasons.join(', ')}`
}

export function describeApproval(request: MediaRequest, manual: boolean) {
  const title = request.mediaType === 'tv' ? `${request.title} · ${seasonScope(request.seasons)}` : request.title
  const intro = `${title} will be approved using the server’s saved choices.`
  if (manual || request.delivery.approval?.manual) {
    return `${intro} Choose a release yourself. This approval skips the immediate search. Existing automatic downloads can still run.`
  }
  return `${intro} Constellarr may automatically download a release and replace existing files.`
}

export const eventLabels: Record<string, string> = {
  created: 'Requested', 're-requested': 'Requested again', approving: 'Approval started', approved: 'Approved',
  'library-added': 'Added to the library', 'approve-failed': 'Approval failed', 'approve-reverted': 'Returned to review',
  cancelled: 'Cancelled', rejected: 'Declined', available: 'Available', incomplete: 'No longer complete', reopened: 'Reopened', widened: 'Request expanded',
}
