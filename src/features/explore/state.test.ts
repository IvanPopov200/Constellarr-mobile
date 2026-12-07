import type { Permission } from '@/api/auth'
import type { AddChoice } from '@/api/discovery'
import type { MediaRequest } from '@/api/requests'
import { ApiError } from '@/api/client'
import { approvalChoice, approvePayload, cardStatus, changedChoices, decisionLabel, decisions, describeAdd, describeApproval, notSetUp, requestLibraryHref, requestState, titleAction } from '@/features/explore/state'
import { routes } from '@/ui/routes'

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
    // A declined request leaves the server's card without requestId, so the requester may ask again.
    ['requester', { requestId: undefined }, 'request'],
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
  it('starts a retried approval from the choices the server saved', () => {
    expect(approvalChoice('tv', { monitored: true, monitorMode: 'future', profileId: 'p2' })).toMatchObject({ monitor: 'future', profileId: 'p2', rootId: '' })
    expect(approvalChoice('tv', { monitored: false })).toMatchObject({ monitor: 'none' })
    expect(approvalChoice('movie', { monitored: false, rootId: 'r1' })).toMatchObject({ monitored: false, rootId: 'r1' })
    expect(approvalChoice('movie')).toMatchObject({ monitored: true, profileId: '' })
  })
  it.each(['latest', 'first', 'missing', 'existing'])('keeps a saved %s monitoring exactly, and leaves it out of the approval unless changed', (mode) => {
    const choice = approvalChoice('tv', { monitored: true, monitorMode: mode, rootId: 'r1' })
    expect(choice).toMatchObject({ monitor: mode })
    expect(approvePayload({})).toEqual({ profileId: undefined, rootId: undefined })
    expect(approvePayload(changedChoices(choice, { ...choice, monitor: 'all' } as AddChoice))).toEqual({ profileId: undefined, rootId: undefined, monitored: true, monitorMode: 'all' })
    expect(describeApproval('Dark', choice, null)).toMatch(new RegExp(`search for the ${mode} season|episodes (without|that already have) a file`))
  })
  it('sends only what the approver touched, first approval or retry, so it cannot undo what another approver saved', () => {
    // Opened with nothing saved; another approver saves None meanwhile; this approver only picks a folder.
    const opened = approvalChoice('tv')
    const edits = changedChoices(opened, { ...opened, rootId: 'r2' })
    expect(edits).toEqual({ rootId: 'r2' })
    expect(approvePayload(edits)).toEqual({ profileId: undefined, rootId: 'r2' })
    // The form then shows the saved None under the folder, and the confirmation promises no download.
    const shown = { ...approvalChoice('tv', { monitored: false, monitorMode: 'none' }), ...edits } as AddChoice
    expect(shown).toMatchObject({ monitor: 'none', rootId: 'r2' })
    expect(describeApproval('Dark', shown, null)).toMatch(/Nothing is downloaded/)
    // An explicit choice of the mode it opened on is still sent.
    const latest = { ...opened, monitor: 'latest' as const }
    expect(approvePayload(changedChoices(latest, opened))).toEqual({ profileId: undefined, rootId: undefined, monitored: true, monitorMode: 'all' })
    const movie = approvalChoice('movie')
    expect(approvePayload(changedChoices(movie, { ...movie, monitored: false } as AddChoice))).toEqual({ profileId: undefined, rootId: undefined, monitored: false })
  })
})

describe('describeApproval', () => {
  const none = { mediaType: 'tv' as const, monitor: 'none' as const, search: true, profileId: '', rootId: '' }
  const movie = (monitored: boolean) => ({ mediaType: 'movie' as const, monitored, search: true, profileId: '', rootId: '' })
  const entry = (patch: object = {}) => ({ monitored: true, autoDownload: true, complete: false, hasFiles: false, profileId: 'hd', ...patch })
  it('promises a search only for a new title that will be monitored', () => {
    expect(describeApproval('Inception', movie(true), null)).toMatch(/will search for it and download/)
    expect(describeApproval('Inception', movie(false), null)).toBe('Inception will be added to the library, not monitored. Nothing is downloaded.')
    expect(describeApproval('Dark', none, null)).toMatch(/Nothing is downloaded/)
  })
  it('keeps a monitored series monitored and searched when None is chosen', () => {
    expect(describeApproval('Dark', none, entry())).toBe('Dark is already in the library. It keeps its current monitoring. Constellarr will search for its monitored episodes and download them.')
    expect(describeApproval('Dark', none, entry({ monitored: false }))).toBe('Dark is already in the library. It stays unmonitored, so nothing is downloaded.')
    expect(describeApproval('Dark', { ...none, monitor: 'future' }, entry({ complete: true, hasFiles: true }))).toBe(
      'Dark is already in the library. It will be monitored for episodes that air from now on. Constellarr will search for its monitored episodes and download them, which may replace the episode files it already has.',
    )
  })
  it('says an existing movie stays monitored, waits for a manual choice, or already has its file', () => {
    expect(describeApproval('Inception', movie(false), entry(), { profile: 'HD' })).toBe('Inception is already in the library; it will use HD quality. It stays monitored. Constellarr will search for it and download the best release.')
    expect(describeApproval('Inception', movie(true), entry({ monitored: false, autoDownload: false }))).toBe('Inception is already in the library. It will be monitored. Nothing downloads automatically; it waits in Wanted until someone chooses a release.')
    expect(describeApproval('Inception', movie(true), entry({ complete: true }))).toMatch(/already has its files, so nothing new is downloaded/)
    expect(describeApproval('Inception', { ...movie(true), profileId: 'hd' }, entry({ complete: true }))).toMatch(/nothing new is downloaded/)
  })
  it('never promises no download when monitoring or another quality profile may want a better copy', () => {
    const uhd = { ...movie(true), profileId: 'uhd' }
    expect(describeApproval('Inception', uhd, entry({ complete: true }), { profile: '4K' })).toBe(
      'Inception is already in the library; it will use 4K quality. It already has its files, but its quality profile may want a better copy: Constellarr may search for one and download it, which may replace the file it already has.',
    )
    expect(describeApproval('Inception', uhd, entry({ complete: true, autoDownload: false }))).toMatch(/would wait in Wanted/)
    expect(describeApproval('Dark', { ...none, profileId: 'uhd' }, entry({ complete: true }))).toMatch(/download it, which may replace the episode files it already has\.$/)
    // Unmonitored files count as complete whatever their quality, so monitoring them may start an upgrade under the same profile.
    expect(describeApproval('Inception', { ...movie(true), profileId: 'hd' }, entry({ monitored: false, complete: true }))).toBe(
      'Inception is already in the library. It will be monitored. It already has its files, but its quality profile may want a better copy: Constellarr may search for one and download it, which may replace the file it already has.',
    )
    expect(describeApproval('Inception', movie(true), entry({ monitored: false, complete: true, autoDownload: false }))).toMatch(/would wait in Wanted/)
  })
  it('warns that a title with files may have them replaced when it is searched under another profile', () => {
    expect(describeApproval('Dark', { ...none, monitor: 'all', profileId: 'uhd' }, entry({ hasFiles: true }), { profile: '4K' })).toBe(
      'Dark is already in the library; it will use 4K quality. It will be monitored for every episode. Constellarr will search for its monitored episodes and download them, which may replace the episode files it already has.',
    )
    expect(describeApproval('Inception', { ...movie(true), profileId: 'uhd' }, entry({ hasFiles: true }))).toMatch(/download the best release, which may replace the file it already has\.$/)
    expect(describeApproval('Dark', { ...none, monitor: 'all', profileId: 'uhd' }, entry({ hasFiles: true, autoDownload: false }))).toMatch(/episodes wait in Wanted/)
  })
  it('leads with the download an existing title may start when whether it is in the library is unknown', () => {
    expect(describeApproval('Inception', movie(false), undefined)).toBe(
      'If Inception is already in the library, its settings are kept. It keeps its current monitoring. It keeps its own download setting: if that downloads automatically, Constellarr will search for it and download the best release, which may replace any file it already has. If not, Inception will be added to the library, not monitored. Nothing is downloaded.',
    )
    expect(describeApproval('Dark', none, undefined)).toMatch(/^If Dark is already in the library, .* Constellarr will search for its monitored episodes/)
  })
  it('never says nothing downloads for a library title the approver cannot read', () => {
    const text = describeApproval('Dark', none, 'unreadable')
    expect(text).toBe(
      'Dark is already in the library. Its library settings are not visible to you, so they are kept. It keeps its current monitoring. It keeps its own download setting: if that downloads automatically, Constellarr will search for its monitored episodes and download them, which may replace any episode files it already has.',
    )
    expect(text).not.toMatch(/[Nn]othing (is downloaded|downloads)/)
  })
})

describe('notSetUp', () => {
  it('reads the server’s reason only from a 503', () => {
    expect(notSetUp(new ApiError('server', 'TMDB needs the Constellarr metadata proxy or a personal TMDB key', 503))).toMatch(/TMDB needs/)
    expect(notSetUp(new ApiError('server', 'upstream failed', 502))).toBeUndefined()
    expect(notSetUp(new Error('x'))).toBeUndefined()
  })
})

describe('approval and add wording', () => {
  it('approves with the chosen monitoring and leaves empty choices to the server', () => {
    expect(approvePayload({ monitor: 'none', rootId: 'r2' })).toEqual({ profileId: undefined, rootId: 'r2', monitored: false, monitorMode: 'none' })
    expect(approvePayload({ monitored: true, profileId: 'p1', rootId: '' })).toEqual({ profileId: 'p1', rootId: undefined, monitored: true })
  })
  it('says whether adding downloads anything', () => {
    const movie = { mediaType: 'movie' as const, monitored: true, profileId: '', rootId: '' }
    expect(describeAdd('Inception', { ...movie, search: true }, { profile: 'HD', root: '/movies' })).toBe('Inception will be added to the library with HD quality, in /movies. Constellarr will search for it and download the best release.')
    expect(describeAdd('Inception', { ...movie, search: false })).toMatch(/wait in Wanted/)
    expect(describeAdd('Dark', { mediaType: 'tv', monitor: 'none', search: false, profileId: '', rootId: '' })).toMatch(/Nothing is downloaded/)
    expect(describeAdd('Dark', { mediaType: 'tv', monitor: 'future', search: true, profileId: '', rootId: '' })).toMatch(/episodes that air from now on/)
  })
})
