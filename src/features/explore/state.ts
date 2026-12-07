import type { Permission } from '@/api/auth'
import type { AddChoice, ExploreCard, TitleType } from '@/api/discovery'
import type { ApproveInput, MediaRequest, RequestStatus } from '@/api/requests'
import { statuses, type Status } from '@/ui/status'

export type RequestState = Status & { detail?: string }

// Backend messages arrive lower-case; shown on their own they read as sentences.
const sentence = (text = '') => text.charAt(0).toUpperCase() + text.slice(1)

// A library title in the shared status vocabulary, else the caller's own request; null for a title nobody asked for.
export function cardStatus(card: Pick<ExploreCard, 'libraryStatus' | 'progress' | 'requestStatus'>): Status | null {
  switch (card.libraryStatus) {
    case undefined:
    case '':
      break
    case 'available':
      return statuses.downloaded
    case 'cutoff-unmet':
      return statuses.upgradeWanted
    case 'downloading':
    case 'queued':
      return statuses.downloading(card.progress)
    case 'importing':
      return statuses.importing
    case 'failed':
    case 'import-failed':
      return statuses.failed()
    case 'unmonitored':
      return statuses.unmonitored
    default:
      return statuses.missing
  }
  if (card.requestStatus === 'approving' || card.requestStatus === 'approved') return { label: 'Approved', tone: 'info' }
  return card.requestStatus === 'pending' ? { label: 'Requested', tone: 'neutral' } : null
}

// A request's state in the web app's words; once approved it reports how delivery is going.
export function requestState(request: Pick<MediaRequest, 'status' | 'delivery' | 'decisionNote'>, canApprove: boolean): RequestState {
  const message = sentence(request.delivery.message)
  switch (request.status) {
    case 'pending':
      return { label: canApprove ? 'Needs review' : 'Waiting for review', tone: 'neutral', detail: request.delivery.phase === 'failed' && message ? `Last approval failed: ${message}` : undefined }
    case 'approving':
      return message ? { label: 'Approval failed', tone: 'destructive', detail: `${message}. Retrying automatically.` } : { label: 'Approving', tone: 'signal', live: true }
    case 'available':
      return { label: 'Available', tone: 'success' }
    case 'rejected':
      return { label: 'Declined', tone: 'neutral', detail: request.decisionNote ? sentence(request.decisionNote) : undefined }
    case 'cancelled':
      return { label: 'Cancelled', tone: 'faint' }
  }
  const progress = request.delivery.progress
  switch (request.delivery.phase) {
    case 'downloading':
      return statuses.downloading(typeof progress === 'number' ? Math.min(1, Math.max(0, progress)) * 100 : null)
    case 'importing':
      return statuses.importing
    case 'searching':
      return { label: 'Searching', tone: 'neutral' }
    case 'failed':
      return { ...statuses.failed(), detail: message || undefined }
    case 'unmonitored':
      return statuses.unmonitored
    case 'removed':
      return { label: 'Removed', tone: 'faint', detail: message || undefined }
    default:
      return { label: 'Approved', tone: 'info' }
  }
}

// People by name, the signed-in account as You; the server names deleted and unknown accounts itself.
export const requesterName = (person: { userId: string; userName: string }, me?: string) => (person.userId === me ? 'You' : person.userName || 'Unknown user')

// The groups of the administrator's Requests list.
export const requestGroups = ['review', 'approved', 'available', 'declined'] as const
export type RequestGroup = (typeof requestGroups)[number]
export const requestGroup = (status: RequestStatus): RequestGroup =>
  status === 'pending' || status === 'approving' ? 'review' : status === 'approved' ? 'approved' : status === 'available' ? 'available' : 'declined'

export type TitleAction = 'library' | 'add' | 'request' | 'requested' | null

// What a title page offers: open a library title, Add for library writers, Request for requesters, nothing otherwise.
export function titleAction(card: Pick<ExploreCard, 'libraryId' | 'requestId'>, can: (permission: Permission) => boolean): TitleAction {
  if (card.libraryId) return 'library'
  if (can('library.write')) return 'add'
  if (card.requestId) return 'requested'
  return can('requests.write') ? 'request' : null
}

// Approval reuses the title page's choices.
export function approvePayload(choice: AddChoice): ApproveInput {
  const common = { profileId: choice.profileId || undefined, rootId: choice.rootId || undefined }
  return choice.mediaType === 'movie' ? { ...common, monitored: choice.monitored } : { ...common, monitored: choice.monitor !== 'none', monitorMode: choice.monitor }
}

export const defaultChoice = (type: TitleType): AddChoice =>
  type === 'movie' ? { mediaType: 'movie', monitored: true, search: true, profileId: '', rootId: '' } : { mediaType: 'tv', monitor: 'all', search: true, profileId: '', rootId: '' }

// The sentence a confirmation shows, saying exactly what adding will do.
export function describeAdd(title: string, choice: AddChoice, where: { profile?: string; root?: string } = {}) {
  const place = [where.profile && `${where.profile} quality`, where.root && `in ${where.root}`].filter(Boolean).join(', ')
  const added = `${title} will be added to the library${place ? ` with ${place}` : ''}`
  if (choice.mediaType === 'movie') {
    if (choice.search) return `${added}. Constellarr will search for it and download the best release.`
    return choice.monitored ? `${added} and wait in Wanted until you choose a release.` : `${added}, not monitored. Nothing is downloaded.`
  }
  if (choice.monitor === 'none') return `${added}, not monitored. Nothing is downloaded.`
  return `${added}. Constellarr will search for ${choice.monitor === 'all' ? 'every episode' : 'episodes that air from now on'} and download them.`
}
