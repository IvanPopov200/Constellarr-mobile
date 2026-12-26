import type { Permission } from '@/api/auth'
import type { ExploreCard } from '@/api/discovery'
import { ApiError } from '@/api/client'
import { canRequest, cardStatus, notSetUp } from '@/features/explore/state'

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

describe('canRequest', () => {
  it.each([
    ['reader', {}, false],
    ['requester', {}, true],
    ['requester', { requestId: 'r1' }, false],
    ['adder', {}, false],
    ['approver', {}, true],
    ['admin', {}, true],
    ['requester', { libraryId: 'm1' }, false],
    ['requester', { requestId: 'r1', requestStatus: 'rejected' }, true],
    ['requester', { mediaType: 'tv', libraryId: 't1', libraryStatus: 'wanted' }, true],
    ['requester', { mediaType: 'tv', libraryId: 't1', libraryStatus: 'available' }, true],
    ['requester', { mediaType: 'tv', requestId: 'r1', requestStatus: 'available', requestSeasons: [2] }, true],
    ['requester', { mediaType: 'tv', requestId: 'r1', requestStatus: 'approving', requestSeasons: [2] }, false],
  ] as const)('checks the %s permission and current request %p', (role, card, allowed) => {
    expect(canRequest({ mediaType: 'movie', ...card } as ExploreCard, can(role))).toBe(allowed)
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
    [{ requestStatus: 'approving' as const }, 'Approving'],
  ])('%p reads %p', (card, label) => {
    expect(cardStatus(card)?.label).toBe(label)
  })
  it('says nothing about a title nobody has', () => {
    expect(cardStatus({})).toBeNull()
  })
})

describe('notSetUp', () => {
  it('reads the server’s reason only from a 503', () => {
    expect(notSetUp(new ApiError('server', 'TMDB needs the Constellarr metadata proxy or a personal TMDB key', 503))).toMatch(/TMDB needs/)
    expect(notSetUp(new ApiError('server', 'upstream failed', 502))).toBeUndefined()
    expect(notSetUp(new Error('x'))).toBeUndefined()
  })
})
