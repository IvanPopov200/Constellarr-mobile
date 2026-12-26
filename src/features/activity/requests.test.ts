import type { MediaRequest } from '@/api/requests'
import { decisionLabel, decisions, describeApproval, requestLibraryHref } from '@/features/activity/requests'
import { requestState, seasonScope } from '@/ui/request-status'
import { routes } from '@/ui/routes'

// The status vocabulary lives beside its animated dot, which needs native Reanimated.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

describe('requestState', () => {
  const request = (patch: Partial<MediaRequest>) => ({ status: 'pending' as const, decisionNote: '', delivery: { phase: 'searching', available: false }, ...patch })
  it('asks an approver to review and tells a requester it waits', () => {
    expect(requestState(request({}), true).label).toBe('Needs review')
    expect(requestState(request({}), false).label).toBe('Waiting for review')
  })
  it('gives the reason a request was declined', () => {
    expect(requestState(request({ status: 'rejected', decisionNote: 'already on a streaming service' }), false)).toMatchObject({ label: 'Declined', detail: 'Already on a streaming service' })
  })
  it('reports delivery once approved, in the shared vocabulary', () => {
    expect(requestState(request({ status: 'approved', delivery: { phase: 'downloading', available: false, progress: 0.425 } }), false)).toMatchObject({ label: 'Downloading 42%', tone: 'signal', live: true })
    expect(requestState(request({ status: 'approved', delivery: { phase: 'failed', available: false, message: 'no release found' } }), false)).toMatchObject({ label: 'Failed', tone: 'destructive', detail: 'No release found' })
    expect(requestState(request({ status: 'approved' }), false).label).toBe('Searching')
  })
  it('shows a failed approval that the server keeps retrying', () => {
    expect(requestState(request({ status: 'approving', delivery: { phase: 'approving', available: false, message: 'root folder missing' } }), true)).toMatchObject({ label: 'Approval failed', tone: 'destructive' })
  })
  it.each([
    ['paused', 'Paused'],
    ['cancelled', 'Download cancelled'],
    ['removed', 'Removed'],
    ['unmonitored', 'Unmonitored'],
    ['unknown', 'Unknown'],
    ['matching', 'Approved'],
  ])('names the %s delivery phase as %s', (phase, label) => {
    expect(requestState(request({ status: 'approved', delivery: { phase, available: false } }), false).label).toBe(label)
  })
  it('says availability is unknown, with the server’s reason, when the library cannot be read after the request was available', () => {
    const unreadable = request({ status: 'available', delivery: { phase: 'unknown', available: false, message: 'the music library could not be read' } })
    expect(requestState(unreadable, false)).toEqual({ label: 'Unknown', tone: 'faint', detail: 'The music library could not be read' })
  })
  it('renders a decided request from its current delivery, not the status it once reached', () => {
    const available = (phase: string, isAvailable = false) => request({ status: 'available', delivery: { phase, available: isAvailable } })
    expect(requestState(available('available', true), false)).toMatchObject({ label: 'Available', tone: 'success' })
    expect(requestState(available('paused'), false).label).toBe('Paused')
    expect(requestState(available('cancelled'), false).label).toBe('Download cancelled')
    expect(requestState(available('downloading'), false).label).toMatch(/^Downloading/)
    expect(requestState(available('matching'), false).label).toBe('Available')
    expect(requestState(request({ status: 'approved', delivery: { phase: 'available', available: true } }), false).label).toBe('Available')
  })
  it('says a removed title is no longer available and drops its library link', () => {
    const removed = { status: 'available' as const, mediaType: 'movie' as const, libraryId: 'm1', decisionNote: '', delivery: { phase: 'removed', available: false, message: 'the library item was removed' } }
    expect(requestState(removed, true)).toMatchObject({ label: 'Removed', detail: 'The library item was removed' })
    expect(requestLibraryHref(removed)).toBeUndefined()
    expect(requestLibraryHref({ ...removed, delivery: { phase: 'available', available: true } })).toEqual(routes.movie('m1'))
    expect(requestLibraryHref({ ...removed, mediaType: 'music' })).toBeUndefined()
  })
})

describe('deciding', () => {
  it.each([
    ['pending', { approve: true, decline: true }, 'Approval tried by'],
    ['approving', { approve: true, decline: false }, 'Approval started by'],
    ['approved', { approve: false, decline: false }, 'Approved by'],
    ['available', { approve: false, decline: false }, 'Approved by'],
    ['rejected', { approve: false, decline: false }, 'Declined by'],
  ] as const)('a %s request allows %p and names its decider %p', (status, allowed, label) => {
    expect(decisions(status)).toEqual(allowed)
    expect(decisionLabel(status)).toBe(label)
  })
  it('distinguishes existing seasons from the whole series and warns about existing automation', () => {
    expect(seasonScope([])).toBe('Whole series')
    expect(seasonScope([1])).toBe('Season 1')
    const request = { title: 'Dark', mediaType: 'tv', seasons: [1, 2], delivery: {} } as MediaRequest
    expect(describeApproval(request, true)).toMatch(/Seasons 1, 2.*skips the immediate search.*automatic downloads can still run/)
    expect(describeApproval(request, false)).toMatch(/automatically download.*replace/)
  })
})
