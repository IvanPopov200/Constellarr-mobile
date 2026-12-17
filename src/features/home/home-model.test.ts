import type { Alert } from '@/api/operations'
import type { Permission } from '@/api/auth'
import type { CalendarEntry } from '@/api/calendar'
import type { ExploreCard } from '@/api/discovery'
import type { Job, TorrentJob } from '@/api/downloads'
import type { JellyfinItem } from '@/api/home'
import type { Movie } from '@/api/movies'
import type { MediaRequest } from '@/api/requests'
import type { Series } from '@/api/tv'
import { ApiError } from '@/api/client'
import { requestState } from '@/ui/request-status'
import { statuses } from '@/ui/status'
import {
  activeTransfers,
  attentionItems,
  comingUp,
  homeSections,
  homeView,
  jellyfinHref,
  jellyfinLabel,
  jellyfinRemaining,
  jellyfinTarget,
  myRequests,
  recentlyAdded,
  shownFailures,
  watchedPercent,
  type HomeQueries,
} from '@/features/home/home-model'

// The status vocabulary lives beside its animated dot, which needs native Reanimated.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const account = (...permissions: Permission[]) => homeSections((permission) => permissions.includes(permission))

describe('sections by permission', () => {
  it('shows a requester only their own requests', () => {
    expect(account('requests.read', 'requests.write')).toEqual({ jellyfin: false, alerts: false, downloads: false, recent: false, comingUp: false, requests: true })
  })

  it('shows a reader their own requests, which the server scopes to them, without needing to request', () => {
    expect(account('requests.read').requests).toBe(true)
    expect(account('requests.write').requests).toBe(false)
  })

  it('shows a viewer the library sections without the queue', () => {
    expect(account('library.read')).toEqual({ jellyfin: true, alerts: false, downloads: false, recent: true, comingUp: true, requests: false })
  })

  it('leaves requests to the Requests list for approvers and adds alerts and the queue for operators', () => {
    expect(account('library.read', 'downloads.read', 'monitoring.read', 'requests.write', 'requests.approve')).toEqual({ jellyfin: true, alerts: true, downloads: true, recent: true, comingUp: true, requests: false })
  })

  it('shows nothing to an account without any of them', () => {
    expect(Object.values(account('settings.read')).some(Boolean)).toBe(false)
  })
})

const jellyfin = (patch: Partial<JellyfinItem>): JellyfinItem => ({ id: 'j1', mediaType: 'movie', title: 'Heat', image: '', url: '', ...patch })

describe('Jellyfin rows', () => {
  it('plays matched movies and episodes with episodeId, links matched TV to its season or series, and leaves unmatched items to Jellyfin', () => {
    expect(jellyfinTarget(jellyfin({ libraryId: 'm1' }))).toEqual({ kind: 'movie', id: 'm1' })
    expect(jellyfinTarget(jellyfin({ mediaType: 'tv', libraryId: 's1', episodeId: 'e1' }))).toEqual({ kind: 'episode', seriesId: 's1', episodeId: 'e1' })
    expect(jellyfinTarget(jellyfin({ mediaType: 'tv', libraryId: 's1' }))).toBeNull()
    expect(jellyfinTarget(jellyfin({}))).toBeNull()
    expect(jellyfinHref(jellyfin({ mediaType: 'tv', libraryId: 's1', season: 2 }))).toEqual({ pathname: '/tv/[id]/season/[season]', params: { id: 's1', season: '2' } })
    expect(jellyfinHref(jellyfin({ mediaType: 'tv', libraryId: 's1' }))).toEqual({ pathname: '/tv/[id]', params: { id: 's1' } })
    expect(jellyfinHref(jellyfin({ libraryId: 'm1' }))).toBeNull()
  })

  it('names an episode by its series with the code and episode title under it, and formats progress and time left', () => {
    expect(jellyfinLabel(jellyfin({ mediaType: 'tv', title: 'Severance', episodeTitle: 'Pilot', season: 1, episode: 2 }))).toEqual({ title: 'Severance', detail: 'S01E02 · Pilot' })
    expect(jellyfinLabel(jellyfin({}))).toEqual({ title: 'Heat', detail: '' })
    expect(watchedPercent(jellyfin({ progress: 42.5 }))).toBe(42.5)
    expect(jellyfinRemaining(jellyfin({ minutesLeft: 75 }))).toBe('1h 15m left')
    expect(jellyfinRemaining(jellyfin({}))).toBe('')
  })
})

const job = (patch: Partial<Job>): Job => ({
  id: 'u1',
  protocol: 'usenet',
  releaseId: '',
  title: 'Heat.1995.1080p',
  status: 'downloading',
  bytesDone: 250,
  bytesTotal: 1000,
  segmentsDone: 0,
  segmentsTotal: 0,
  missingSegments: 0,
  bytesPerSecond: 50,
  createdAt: '2026-12-07T10:00:00Z',
  updatedAt: '2026-12-07T10:00:00Z',
  files: [],
  ...patch,
})

const torrent = (patch: Partial<TorrentJob>): TorrentJob => ({
  id: 't1',
  infoHash: 'abc',
  name: 'Severance.S01E02',
  source: 'torznab',
  status: 'downloading',
  private: false,
  bytesDone: 500,
  bytesTotal: 1000,
  uploaded: 0,
  downloadRate: 100,
  uploadRate: 0,
  ratio: 0,
  peers: 1,
  seeds: 1,
  piecesDone: 0,
  piecesTotal: 0,
  etaSeconds: 5,
  seedRatioLimit: 0,
  seedTimeLimitMinutes: 0,
  seedRule: 'either',
  seedingElapsedSeconds: 0,
  addedAt: '2026-12-07T09:00:00Z',
  updatedAt: '2026-12-07T09:00:00Z',
  files: [],
  ...patch,
})

describe('active transfers', () => {
  it('keeps work on its way to the library in the order it was added, with live figures', () => {
    const rows = activeTransfers(
      [job({}), job({ id: 'u2', status: 'completed', createdAt: '2026-12-07T08:00:00Z', link: { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'pending' } }), job({ id: 'u3', status: 'completed' }), job({ id: 'u4', status: 'failed' })],
      [torrent({}), torrent({ id: 't2', status: 'seeding' })],
    )
    expect(rows.map((row) => [row.key, row.status.label, row.percent])).toEqual([
      ['usenet:u2', 'Importing', 100],
      ['torrent:t1', 'Downloading 50%', 50],
      ['usenet:u1', 'Downloading 25%', 25],
    ])
    expect(rows[2]).toMatchObject({ bytesPerSecond: 50, remainingSeconds: 15, href: { pathname: '/downloads/[protocol]/[id]', params: { protocol: 'usenet', id: 'u1' } } })
    expect(rows[1]).toMatchObject({ bytesPerSecond: 100, remainingSeconds: 5 })
  })

  it('names a transfer by what the library grabbed it for', () => {
    const [row] = activeTransfers([], [torrent({ link: { mediaType: 'tv', libraryId: 's1', title: 'Severance', poster: '/p.jpg', episodes: [{ season: 1, episode: 2 }], import: 'pending' } })])
    expect(row).toMatchObject({ title: 'Severance · S01E02', poster: '/p.jpg', kind: 'tv' })
  })

  it('shows a queue-wide pause as held, without speed', () => {
    const [row] = activeTransfers([job({})], [], true)
    expect(row).toMatchObject({ status: { label: 'Held' }, bytesPerSecond: 0, remainingSeconds: null })
  })
})

const alert = (patch: Partial<Alert>): Alert => ({ name: 'job_stuck', enabled: true, severity: 'warning', firing: true, value: 1, message: '1 jobs have not progressed for more than 120 minutes.', ...patch })

describe('needs attention', () => {
  it('lists critical alerts first and links only those the phone can deal with', () => {
    const items = attentionItems({ alerts: [alert({}), alert({ name: 'db_health', severity: 'critical', message: 'The database has been unreachable for 2 consecutive checks.' })] })
    expect(items.map((item) => [item.title, item.href, item.tone])).toEqual([
      ['Database unreachable', undefined, 'destructive'],
      ['Stuck downloads', '/downloads', 'signal'],
    ])
    expect(items[0].detail).toBe('The database has been unreachable for 2 consecutive checks. Open System health in the web app.')
  })

  it('names a disk-space hold once, whether or not the alert already says it', () => {
    expect(attentionItems({ diskHold: '3 GB free, needs 8 GB' }).map((item) => item.title)).toEqual(['Waiting for disk space'])
    expect(attentionItems({ diskHold: '3 GB free', alerts: [alert({ name: 'filesystem_low_space' })] }).map((item) => item.title)).toEqual(['Low disk space'])
  })

  it('shows the latest failures, each opening its transfer, and counts the rest', () => {
    const jobs = [
      job({ id: 'a', status: 'failed', error: 'missing segments; retry the download', finishedAt: '2026-12-07T10:00:00Z' }),
      job({ id: 'b', status: 'failed', replaced: true }),
      job({ id: 'c', status: 'completed', finishedAt: '2026-12-07T12:00:00Z', link: { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'failed' } }),
      job({ id: 'd', status: 'failed', error: '', finishedAt: '2026-12-07T09:00:00Z' }),
    ]
    const torrents = [torrent({ id: 'e', status: 'seeding', processing: { state: 'failed', error: 'no space left' }, completedAt: '2026-12-07T11:00:00Z' })]
    const items = attentionItems({ jobs, torrents })
    expect(items.map((item) => [item.key, item.title, item.detail])).toEqual([
      ['usenet:c', 'Heat', 'The library could not import this download.'],
      ['torrent:e', 'Severance.S01E02', 'No space left'],
      ['usenet:a', 'Heat.1995.1080p', 'Missing segments'],
      ['failures', '1 more failed download', 'Open Downloads for details.'],
    ])
    expect(items).toHaveLength(shownFailures + 1)
    expect(items[0].href).toEqual({ pathname: '/downloads/[protocol]/[id]', params: { protocol: 'usenet', id: 'c' } })
  })

  it('is empty when nothing needs anyone', () => {
    expect(attentionItems({ alerts: [], jobs: [job({})], torrents: [torrent({})] })).toEqual([])
  })

  it('adds a direct release-picker link only for linked failures when the account may choose releases', () => {
    const linked = job({
      id: 'u-miss',
      status: 'failed',
      error: 'too many missing articles',
      finishedAt: '2026-12-07T12:00:00Z',
      link: { mediaType: 'tv', libraryId: 's1', title: 'Severance', episodes: [{ season: 2, episode: 3 }], import: 'pending' },
    })
    const unlinked = job({ id: 'u-hand', status: 'failed', error: 'release rejected by user', finishedAt: '2026-12-07T11:00:00Z' })
    const allowed = attentionItems({ jobs: [linked, unlinked], chooseRelease: true })
    expect(allowed[0]).toMatchObject({
      detail: 'This release is missing or incomplete on the configured Usenet servers.',
      releaseHref: { pathname: '/tv/[id]/season/[season]', params: { id: 's1', season: '2', releases: '1', episode: '3' } },
    })
    expect(allowed[1]).toMatchObject({ detail: 'Release rejected and blocklisted.', releaseHref: undefined })
    expect(attentionItems({ jobs: [linked], chooseRelease: false })[0].releaseHref).toBeUndefined()
  })
})

const title = { imdbId: 'tt1', title: 'Heat', year: 1995, type: 'movie', released: '1995-12-15', rating: null, votes: 0, runtime: 0, directors: null, cast: null, genres: null, languages: null, countries: null, certification: '', poster: '/heat.jpg', plot: '' }

const movie = (patch: Partial<Movie>): Movie => ({
  id: 'm1',
  metadata: title,
  monitored: true,
  autoDownload: true,
  profileId: '',
  rootId: '',
  tags: null,
  collection: '',
  files: null,
  status: 'available',
  addedAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  lastSearchAt: null,
  error: '',
  ...patch,
})

const show = (patch: Partial<Series>): Series => ({
  id: 's1',
  metadata: { ...title, title: 'Severance', year: 2022, poster: '/sev.jpg' },
  monitored: true,
  monitorMode: 'all',
  profileId: '',
  rootId: '',
  tags: null,
  addedAt: '2026-12-03T10:00:00Z',
  updatedAt: '2026-12-03T10:00:00Z',
  lastRefreshAt: null,
  error: '',
  status: 'available',
  downloaded: 9,
  total: 9,
  wanted: 0,
  ...patch,
})

describe('recently added', () => {
  it('mixes movies and series newest first, up to the limit, linking to their pages', () => {
    const cards = recentlyAdded([movie({}), movie({ id: 'm2', addedAt: '2026-12-05T10:00:00Z' })], [show({})], 2)
    expect(cards.map((card) => [card.key, card.href])).toEqual([
      ['movie:m2', { pathname: '/movies/[id]', params: { id: 'm2' } }],
      ['tv:s1', { pathname: '/tv/[id]', params: { id: 's1' } }],
    ])
    expect(cards[1]).toMatchObject({ title: 'Severance', meta: '2022', status: null, kind: 'tv' })
  })

  it('shows the library’s state when a title is not simply there', () => {
    const status = (movies: Movie[], series: Series[]) => recentlyAdded(movies, series).map((card) => card.status)
    expect(status([movie({}), movie({ id: 'm2', status: 'downloading', progress: 40 }), movie({ id: 'm3', status: 'wanted' }), movie({ id: 'm4', monitored: false })], [])).toEqual(
      expect.arrayContaining([null, statuses.downloading(40), statuses.missing, statuses.unmonitored]),
    )
    expect(status([], [show({})])).toEqual([null])
    // Every episode has a file, so the series only wants upgrades, as Library says.
    expect(status([], [show({ wanted: 2 })])).toEqual([statuses.upgradeWanted])
    expect(status([], [show({ wanted: 2, downloaded: 7 })])).toEqual([statuses.missing])
  })
})

const entry = (patch: Partial<CalendarEntry>): CalendarEntry => ({ id: 'c1', mediaType: 'movie', source: '', title: 'Heat', subtitle: '', date: '2026-12-08', year: 1995, poster: '', libraryId: 'm1', status: 'wanted', ...patch })

describe('coming up', () => {
  it('takes the next releases from today in day order and says what and when', () => {
    const rows = comingUp(
      [
        entry({ id: 'later', date: '2026-12-20' }),
        entry({ id: 'past', date: '2026-12-06' }),
        entry({ id: 'ep', mediaType: 'tv', title: 'Severance', subtitle: 'S02E03 Who Is Alive?', season: 2, episode: 3, date: '2026-12-07', libraryId: 's1', episodeId: 'e3' }),
        entry({ id: 'album', mediaType: 'music', title: 'New Album', artist: 'Artist', subtitle: 'Album', date: '2026-12-08', libraryId: 'a1' }),
      ],
      '2026-12-07',
      3,
    )
    expect(rows.map((row) => row.key)).toEqual(['ep', 'album', 'later'])
    expect(rows[0]).toMatchObject({ detail: 'Today · S02E03 Who Is Alive?', href: { pathname: '/tv/[id]/episode/[episodeId]', params: { id: 's1', episodeId: 'e3' } } })
    expect(rows[1]).toMatchObject({ detail: 'Tomorrow · Artist', href: { pathname: '/music/albums/[id]', params: { id: 'a1' } } })
    expect(rows[2].detail).toMatch(/^.*20.* · Movie$/)
  })

  it('has no link for an entry outside the library', () => {
    expect(comingUp([entry({ libraryId: '' })], '2026-12-07')[0].href).toBeUndefined()
  })
})

const request = (patch: Partial<MediaRequest>): MediaRequest => ({
  id: 'r1',
  userId: 'u1',
  userName: 'Sam',
  mediaType: 'movie',
  provider: 'omdb',
  providerId: 'tt1',
  title: 'Heat',
  year: 1995,
  poster: '',
  status: 'pending',
  message: '',
  decisionNote: '',
  decidedBy: '',
  decidedByName: '',
  decidedAt: null,
  libraryId: '',
  delivery: { phase: '', available: false },
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  ...patch,
})

describe('your requests', () => {
  it('puts open requests first and keeps the server order within each group', () => {
    const list = [request({ id: 'done', status: 'available' }), request({ id: 'new' }), request({ id: 'declined', status: 'rejected' }), request({ id: 'approved', status: 'approved' })]
    expect(myRequests(list, 3).map((item) => item.id)).toEqual(['new', 'approved', 'done'])
  })

  it('says how each request is going in the words Requests uses', () => {
    const label = (patch: Partial<MediaRequest>) => requestState(request(patch), false).label
    expect(label({})).toBe('Waiting for review')
    expect(label({ status: 'approving', delivery: { phase: '', available: false, message: 'no profile' } })).toBe('Approval failed')
    expect(label({ status: 'approved' })).toBe('Approved')
    expect(label({ status: 'available', delivery: { phase: 'removed', available: false } })).toBe('Removed')
  })
})

// A query as Home reads it: answered with data, failed after (or without) loading, or not answered yet.
const answered = <T,>(data: T) => ({ data, error: null, isError: false, isPending: false })
const failed = <T,>(data?: T) => ({ data, error: new ApiError('server', 'Upstream failed.'), isError: true, isPending: false })
const waiting = { data: undefined, error: null, isError: false, isPending: true }

const queries = (patch: Partial<HomeQueries> = {}): HomeQueries => ({
  jellyfin: answered({ continueWatching: [jellyfin({})], nextUp: [] }),
  alerts: answered([alert({})]),
  usenet: answered([job({ id: 'u1' }), job({ id: 'u2', status: 'failed', error: 'no space' })]),
  torrents: answered([torrent({})]),
  policy: answered({ effective: { paused: false, held: false } } as never),
  movies: answered([movie({})]),
  series: answered([show({})]),
  comingUp: answered({ entries: [entry({})], sources: [], from: '', to: '' }),
  requests: answered({ requests: [request({})], canApprove: false, permissions: {} as never }),
  ...patch,
})

const everything = account('library.read', 'downloads.read', 'monitoring.read', 'requests.read')

describe('Home after permissions change', () => {
  it('shows nothing it still holds from a permission the account has lost', () => {
    const view = homeView(account('requests.read'), queries(), '2026-12-07')
    expect([view.continueWatching, view.nextUp, view.attention, view.transfers.rows, view.recent.rows, view.comingUp.rows]).toEqual([[], [], [], [], [], []])
    expect(view.requests.rows).toHaveLength(1)
  })

  it('drops the alerts but keeps failed downloads when only monitoring is revoked', () => {
    const view = homeView(account('library.read', 'downloads.read'), queries(), '2026-12-07')
    expect(view.attention.map((item) => item.key)).toEqual(['usenet:u2'])
  })

  it('links an alert to Downloads only for an account that may open it', () => {
    expect(homeView(everything, queries(), '2026-12-07').attention[0]).toMatchObject({ title: 'Stuck downloads', href: '/downloads' })
    const [stuck] = homeView(account('monitoring.read'), queries(), '2026-12-07').attention
    expect(stuck.href).toBeUndefined()
    expect(stuck.detail).toContain('Open System health in the web app.')
  })
})

describe('Home when a source fails', () => {
  it('shows the Usenet rows beside the torrent failure', () => {
    const view = homeView(everything, queries({ torrents: failed([torrent({})]) }), '2026-12-07')
    expect(view.transfers.rows.map((row) => row.key)).toEqual(['usenet:u1'])
    expect(view.transfers.error).toBeInstanceOf(ApiError)
  })

  it('shows the movie cards beside the TV failure', () => {
    const view = homeView(everything, queries({ series: failed() }), '2026-12-07')
    expect(view.recent.rows.map((card) => card.key)).toEqual(['movie:m1'])
    expect(view.recent.error).toBeInstanceOf(ApiError)
  })

  it('reports a failed refresh of a list that was empty instead of calling Home empty', () => {
    const empty = queries({ jellyfin: answered({ continueWatching: [], nextUp: [] }), alerts: answered([]), usenet: answered([]), torrents: answered([]), movies: answered([]), series: answered([]), comingUp: answered({ entries: [], sources: [], from: '', to: '' }), requests: answered({ requests: [], canApprove: false, permissions: {} as never }) })
    expect(homeView(everything, empty, '2026-12-07').nothing).toBe(true)
    const view = homeView(everything, { ...empty, comingUp: failed({ entries: [], sources: [], from: '', to: '' }) }, '2026-12-07')
    expect(view.nothing).toBe(false)
    expect(view.comingUp).toMatchObject({ rows: [], error: expect.any(ApiError) })
  })

  it('hides the Jellyfin rails when their refresh fails, whatever was loaded before', () => {
    const view = homeView(everything, queries({ jellyfin: failed({ continueWatching: [jellyfin({})], nextUp: [jellyfin({})] }) }), '2026-12-07')
    expect([view.continueWatching, view.nextUp]).toEqual([[], []])
  })

  it('shows what loaded while another source of the section is still loading', () => {
    const view = homeView(everything, queries({ series: waiting, torrents: waiting }), '2026-12-07')
    expect(view.recent).toMatchObject({ rows: [expect.objectContaining({ key: 'movie:m1' })], loading: true })
    expect(view.transfers.rows.map((row) => row.key)).toEqual(['usenet:u1'])
    expect(view.nothing).toBe(false)
  })

  it('keeps loading, not empty, while a section has nothing yet', () => {
    const view = homeView(everything, queries({ usenet: answered([]), torrents: waiting }), '2026-12-07')
    expect(view.transfers).toMatchObject({ rows: [], loading: true })
    expect(view.nothing).toBe(false)
  })

  it('reports a failed transfer policy instead of calling empty queues nothing', () => {
    const quiet = queries({ jellyfin: answered({ continueWatching: [], nextUp: [] }), alerts: answered([]), usenet: answered([]), torrents: answered([]), movies: answered([]), series: answered([]), comingUp: answered({ entries: [], sources: [], from: '', to: '' }), requests: answered({ requests: [], canApprove: false, permissions: {} as never }) })
    const view = homeView(everything, { ...quiet, policy: failed() }, '2026-12-07')
    expect(view.transfers).toMatchObject({ rows: [], error: expect.any(ApiError) })
    expect(view.nothing).toBe(false)
  })

  it('prefers an Explore card with a backdrop for the spotlight and drops it when library.read is revoked', () => {
    const plain: ExploreCard = { mediaType: 'movie', tmdbId: 1, title: 'Plain', overview: '', poster: '/p.jpg', backdrop: '', rating: 7.2 }
    const hero: ExploreCard = { mediaType: 'tv', tmdbId: 2, title: 'Dune', overview: 'Desert', poster: '/d.jpg', backdrop: 'https://img/dune.jpg', rating: 8.6 }
    const withExplore = queries({ explore: answered({ region: 'US', permissions: { approve: false, requestsWrite: false, libraryWrite: true }, rows: [{ id: 'trending', title: 'Trending this week', cards: [plain, hero] }] }) })
    expect(homeView(everything, withExplore, '2026-12-07').spotlight).toEqual({ kind: 'explore', card: hero, rowTitle: 'Trending this week' })
    expect(homeView(account('requests.read'), withExplore, '2026-12-07').spotlight).toBeNull()
    expect(homeView(account('requests.read'), withExplore, '2026-12-07').explore).toBeNull()
  })

  it('keeps Home loading or shows a failure while Explore is pending or fails, while ignoring 503 setup', () => {
    const empty = queries({ jellyfin: answered({ continueWatching: [], nextUp: [] }), alerts: answered([]), usenet: answered([]), torrents: answered([]), movies: answered([]), series: answered([]), comingUp: answered({ entries: [], sources: [], from: '', to: '' }), requests: answered({ requests: [], canApprove: false, permissions: {} as never }) })
    expect(homeView(everything, { ...empty, explore: waiting }, '2026-12-07')).toMatchObject({ nothing: false, exploreLoading: true })
    expect(homeView(everything, { ...empty, explore: failed() }, '2026-12-07')).toMatchObject({ nothing: false, exploreError: expect.any(ApiError) })
    const notConfigured = { data: undefined, error: new ApiError('server', 'No TMDB key.', 503), isError: true, isPending: false }
    expect(homeView(everything, { ...empty, explore: notConfigured }, '2026-12-07')).toMatchObject({ nothing: true, exploreError: undefined })
  })
})
