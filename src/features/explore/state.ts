import type { Href } from 'expo-router'

import type { Permission } from '@/api/auth'
import { ApiError } from '@/api/client'
import type { AddChoice, ExploreCard, SeriesMonitor, TitleType } from '@/api/discovery'
import type { ApprovalState, ApproveInput, MediaRequest, RequestStatus } from '@/api/requests'
import { routes } from '@/ui/routes'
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
    case 'paused':
      return statuses.paused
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

// A request's state in the web app's words; once approved it reports how delivery is going now, since the server keeps
// an available request available while a replacement download is paused, cancelled, or failing.
export function requestState(request: Pick<MediaRequest, 'status' | 'delivery' | 'decisionNote'>, canApprove: boolean): RequestState {
  const message = sentence(request.delivery.message)
  switch (request.status) {
    case 'pending':
      return { label: canApprove ? 'Needs review' : 'Waiting for review', tone: 'neutral', detail: request.delivery.phase === 'failed' && message ? `Last approval failed: ${message}` : undefined }
    case 'approving':
      return message ? { label: 'Approval failed', tone: 'destructive', detail: `${message}. Retrying automatically.` } : { label: 'Approving', tone: 'signal', live: true }
    case 'rejected':
      return { label: 'Declined', tone: 'neutral', detail: request.decisionNote ? sentence(request.decisionNote) : undefined }
    case 'cancelled':
      return { label: 'Cancelled', tone: 'faint' }
  }
  const progress = request.delivery.progress
  if (request.delivery.available || request.delivery.phase === 'available') return { label: 'Available', tone: 'success' }
  switch (request.delivery.phase) {
    case 'downloading':
      return statuses.downloading(typeof progress === 'number' ? Math.min(1, Math.max(0, progress)) * 100 : null)
    case 'importing':
      return statuses.importing
    case 'searching':
      return { label: 'Searching', tone: 'neutral' }
    case 'failed':
      return { ...statuses.failed(), detail: message || undefined }
    case 'paused':
      return statuses.paused
    case 'cancelled':
      return { label: 'Download cancelled', tone: 'faint', detail: message || undefined }
    case 'unmonitored':
      return statuses.unmonitored
    case 'removed':
      return { label: 'Removed', tone: 'faint', detail: message || undefined }
    default:
      return request.status === 'available' ? { label: 'Available', tone: 'success' } : { label: 'Approved', tone: 'info' }
  }
}

// The library page a request leads to; none for music or once the title was removed from the library.
export function requestLibraryHref(request: Pick<MediaRequest, 'mediaType' | 'libraryId' | 'delivery'>): Href | undefined {
  if (!request.libraryId || request.delivery.phase === 'removed') return undefined
  if (request.mediaType === 'movie') return routes.movie(request.libraryId)
  return request.mediaType === 'tv' ? routes.series(request.libraryId) : undefined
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
  review: ['pending', 'approving'],
  approved: ['approved'],
  available: ['available'],
  declined: ['rejected', 'cancelled'],
} as const satisfies Record<string, readonly RequestStatus[]>
export type RequestGroup = keyof typeof requestGroups

export type TitleAction = 'library' | 'add' | 'request' | 'requested' | null

// What a title page offers: open a library title, Add for library writers, Request for requesters, nothing otherwise.
export function titleAction(card: Pick<ExploreCard, 'libraryId' | 'requestId'>, can: (permission: Permission) => boolean): TitleAction {
  if (card.libraryId) return 'library'
  if (can('library.write')) return 'add'
  if (card.requestId) return 'requested'
  return can('requests.write') ? 'request' : null
}

// Approval reuses the title page's choices. A retry leaves out monitoring the approver did not change, so the server
// keeps exactly what it saved.
export function approvePayload(choice: AddChoice, saved?: ApprovalState): ApproveInput {
  const common = { profileId: choice.profileId || undefined, rootId: choice.rootId || undefined }
  if (choice.mediaType === 'movie') return { ...common, monitored: choice.monitored }
  const kept = saved && approvalChoice('tv', saved)
  if (kept?.mediaType === 'tv' && kept.monitor === choice.monitor) return common
  return { ...common, monitored: choice.monitor !== 'none', monitorMode: choice.monitor }
}

export const defaultChoice = (type: TitleType): AddChoice =>
  type === 'movie' ? { mediaType: 'movie', monitored: true, search: true, profileId: '', rootId: '' } : { mediaType: 'tv', monitor: 'all', search: true, profileId: '', rootId: '' }

// A retried approval starts from the choices the server saved for it, which it keeps unless new ones are sent.
export function approvalChoice(type: TitleType, saved?: ApprovalState): AddChoice {
  const choice = defaultChoice(type)
  if (!saved) return choice
  const places = { profileId: saved.profileId ?? '', rootId: saved.rootId ?? '' }
  if (choice.mediaType === 'movie') return { ...choice, ...places, monitored: saved.monitored }
  return { ...choice, ...places, monitor: !saved.monitored ? 'none' : ((saved.monitorMode || 'all') as SeriesMonitor) }
}

const episodes: Record<SeriesMonitor, string> = {
  all: 'every episode',
  future: 'episodes that air from now on',
  none: 'no episodes',
  missing: 'episodes without a file',
  existing: 'episodes that already have a file',
  first: 'the first season',
  latest: 'the latest season',
}

type Places = { profile?: string; root?: string }
const placeText = (where: Places) => [where.profile && `${where.profile} quality`, where.root && `in ${where.root}`].filter(Boolean).join(', ')

// The sentence a confirmation shows, saying exactly what adding will do.
export function describeAdd(title: string, choice: AddChoice, where: Places = {}) {
  const place = placeText(where)
  const added = `${title} will be added to the library${place ? ` with ${place}` : ''}`
  if (choice.mediaType === 'movie') {
    if (choice.search) return `${added}. Constellarr will search for it and download the best release.`
    return choice.monitored ? `${added} and wait in Wanted until you choose a release.` : `${added}, not monitored. Nothing is downloaded.`
  }
  if (choice.monitor === 'none') return `${added}, not monitored. Nothing is downloaded.`
  return `${added}. Constellarr will search for ${episodes[choice.monitor]} and download them.`
}

// A library entry as approval sees it; null when the title is not in the library, 'unreadable' when it is but this
// account cannot read it (no library.read), undefined when even that is unknown.
export type LibraryEntry = { monitored: boolean; autoDownload: boolean; complete: boolean }

// What approving does as the server applies it (approval.go): a new title takes the choices; one already in the library
// keeps its monitoring and download setting, takes any monitoring and places chosen, and is searched for what is monitored.
export function describeApproval(title: string, choice: AddChoice, entry: LibraryEntry | null | 'unreadable' | undefined, where: Places = {}) {
  const monitors = choice.mediaType === 'movie' ? choice.monitored : choice.monitor !== 'none'
  const added = describeAdd(title, { ...choice, search: monitors }, where)
  if (entry === null) return added
  const tv = choice.mediaType === 'tv'
  const change = tv && monitors ? `It will be monitored for ${episodes[choice.monitor]}.` : monitors ? 'It will be monitored.' : 'It keeps its current monitoring.'
  const unknown = `${change} It keeps its own download setting: if that downloads automatically, Constellarr will search for ${tv ? 'its monitored episodes and download them' : 'it and download the best release'}.`
  if (entry === undefined) return `${added} If it is already in the library instead, its settings are kept. ${unknown}`
  const place = placeText(where)
  const intro = `${title} is already in the library${place ? `; it will use ${place}` : ''}.`
  if (entry === 'unreadable') return `${intro} Its library settings are not visible to you, so they are kept. ${unknown}`
  if (!entry.monitored && !monitors) return `${intro} It stays unmonitored, so nothing is downloaded.`
  const changed = tv && monitors ? change : !entry.monitored ? 'It will be monitored.' : !monitors ? (tv ? 'It keeps its current monitoring.' : 'It stays monitored.') : ''
  const outcome =
    entry.complete && !(tv && monitors)
      ? 'It already has its files, so nothing new is downloaded.'
      : entry.autoDownload
        ? `Constellarr will search for ${tv ? 'its monitored episodes and download them' : 'it and download the best release'}.`
        : `Nothing downloads automatically; ${tv ? 'episodes wait' : 'it waits'} in Wanted until someone chooses a release.`
  return [intro, changed, outcome].filter(Boolean).join(' ')
}
