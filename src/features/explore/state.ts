import type { Permission } from '@/api/auth'
import { ApiError } from '@/api/client'
import type { ExploreCard } from '@/api/discovery'
import { exploreCardStatus } from '@/ui/title-status'

// An Explore card's state is shared with search and recommendations.
export const cardStatus = exploreCardStatus

// Explore answers 503 when the server has neither the metadata proxy nor a TMDB key; that is setup, not a failure.
export const notSetUp = (error: unknown) => (error instanceof ApiError && error.status === 503 ? error.message : undefined)

export const activeRequest = (card: Pick<ExploreCard, 'requestId' | 'requestStatus'>) =>
  !!card.requestId && card.requestStatus !== 'rejected' && card.requestStatus !== 'cancelled'

export function canRequest(card: ExploreCard, can: (permission: Permission) => boolean) {
  if (!can('requests.write') || card.requestStatus === 'approving') return false
  if (activeRequest(card)) return card.mediaType === 'tv' && !!card.requestSeasons?.length
  return !card.libraryId || card.mediaType === 'tv'
}
