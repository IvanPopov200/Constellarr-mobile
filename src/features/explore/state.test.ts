import type { Permission } from '@/api/auth'
import type { MediaRequest } from '@/api/requests'
import { approvePayload, cardStatus, describeAdd, requestGroup, requestState, titleAction } from '@/features/explore/state'

// The status vocabulary lives beside its animated dot, which needs native Reanimated.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const roles: Record<string, Permission[]> = {
  reader: ['library.read'],
  requester: ['library.read', 'requests.read', 'requests.write'],
  adder: ['library.read', 'library.write'],
  approver: ['library.read', 'requests.read', 'requests.write', 'requests.approve'],
  admin: ['library.read', 'library.write', 'requests.read', 'requests.write', 'requests.approve'],
}
const can = (role: string) => (permission: Permission) => roles[role].includes(permission)

describe('titleAction', () => {
  it.each([
    ['reader', {}, null],
    ['requester', {}, 'request'],
    ['requester', { requestId: 'r1' }, 'requested'],
    ['adder', {}, 'add'],
    ['adder', { requestId: 'r1' }, 'add'],
    ['approver', {}, 'request'],
    ['admin', {}, 'add'],
    ['requester', { libraryId: 'm1' }, 'library'],
    ['reader', { libraryId: 'm1' }, 'library'],
  ])('offers a %s on %p: %p', (role, card, action) => {
    expect(titleAction(card, can(role))).toBe(action)
  })
})

describe('cardStatus', () => {
  it.each([
    [{ libraryStatus: 'available' }, 'Downloaded'],
    [{ libraryStatus: 'missing' }, 'Missing'],
    [{ libraryStatus: 'wanted' }, 'Missing'],
    [{ libraryStatus: 'downloading', progress: 42.7 }, 'Downloading 42%'],
    [{ libraryStatus: 'cutoff-unmet' }, 'Upgrade wanted'],
    [{ libraryStatus: 'import-failed' }, 'Failed'],
    [{ libraryStatus: 'unmonitored' }, 'Unmonitored'],
    [{ requestStatus: 'pending' as const }, 'Requested'],
    [{ requestStatus: 'approving' as const }, 'Approved'],
  ])('%p reads %p', (card, label) => {
    expect(cardStatus(card)?.label).toBe(label)
  })
  it('says nothing about a title nobody has', () => {
    expect(cardStatus({})).toBeNull()
  })
})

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
    ['pending', 'review'],
    ['approving', 'review'],
    ['approved', 'approved'],
    ['available', 'available'],
    ['rejected', 'declined'],
    ['cancelled', 'declined'],
  ] as const)('groups %s under %s', (status, group) => {
    expect(requestGroup(status)).toBe(group)
  })
})

describe('approval and add wording', () => {
  it('approves with the chosen monitoring and leaves empty choices to the server', () => {
    expect(approvePayload({ mediaType: 'tv', monitor: 'none', search: true, profileId: '', rootId: 'r2' })).toEqual({ profileId: undefined, rootId: 'r2', monitored: false, monitorMode: 'none' })
    expect(approvePayload({ mediaType: 'movie', monitored: true, search: true, profileId: 'p1', rootId: '' })).toEqual({ profileId: 'p1', rootId: undefined, monitored: true })
  })
  it('says whether adding downloads anything', () => {
    const movie = { mediaType: 'movie' as const, monitored: true, profileId: '', rootId: '' }
    expect(describeAdd('Inception', { ...movie, search: true }, { profile: 'HD', root: '/movies' })).toBe('Inception will be added to the library with HD quality, in /movies. Constellarr will search for it and download the best release.')
    expect(describeAdd('Inception', { ...movie, search: false })).toMatch(/wait in Wanted/)
    expect(describeAdd('Dark', { mediaType: 'tv', monitor: 'none', search: false, profileId: '', rootId: '' })).toMatch(/Nothing is downloaded/)
    expect(describeAdd('Dark', { mediaType: 'tv', monitor: 'future', search: true, profileId: '', rootId: '' })).toMatch(/episodes that air from now on/)
  })
})
