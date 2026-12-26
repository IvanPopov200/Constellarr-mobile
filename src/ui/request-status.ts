import type { MediaRequest } from '@/api/requests'
import { statuses, type Status } from '@/ui/status'

export type RequestState = Status & { detail?: string }

// Backend messages arrive lower-case; shown on their own they read as sentences.
const sentence = (text = '') => text.charAt(0).toUpperCase() + text.slice(1)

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
    // The server could not read the library, so an earlier Available no longer holds.
    case 'unknown':
      return { label: 'Unknown', tone: 'faint', detail: message || undefined }
    default:
      return request.status === 'available' ? { label: 'Available', tone: 'success' } : { label: 'Approved', tone: 'info' }
  }
}

// People by name, the signed-in account as You; the server names deleted and unknown accounts itself.
export const requesterName = (person: { userId: string; userName: string }, me?: string) => (person.userId === me ? 'You' : person.userName || 'Unknown user')

export function seasonScope(seasons?: number[]) {
  if (!seasons?.length) return 'Whole series'
  return seasons.length === 1 ? `Season ${seasons[0]}` : `Seasons ${seasons.join(', ')}`
}
