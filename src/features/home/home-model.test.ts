import type { Alert } from '@/api/alerts'
import type { Permission } from '@/api/auth'
import type { CalendarEntry } from '@/api/calendar'
import type { Job, TorrentJob } from '@/api/downloads'
import type { JellyfinItem } from '@/api/home'
import type { Movie } from '@/api/movies'
import type { MediaRequest } from '@/api/requests'
import type { Series } from '@/api/tv'
import { statuses } from '@/ui/status'
import {
  activeTransfers,
  attentionItems,
  comingUp,
  homeSections,
  jellyfinLabel,
  jellyfinTarget,
  movieStatus,
  myRequests,
  recentlyAdded,
  requestStatus,
  seriesStatus,
  shownFailures,
  withProgress,
} from '@/features/home/home-model'

// The status vocabulary lives beside its animated dot, which needs native Reanimated.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const account = (...permissions: Permission[]) => homeSections((permission) => permissions.includes(permission))

describe('sections by permission', () => {
  it('shows a requester only their own requests', () => {
    expect(account('requests.read', 'requests.write')).toEqual({ jellyfin: false, alerts: false, downloads: false, recent: false, comingUp: false, requests: true })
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

const jellyfin = (patch: Partial<JellyfinItem>): JellyfinItem => ({ id: 'j1', kind: 'movie', title: 'Heat', poster: '', position: 0, duration: 6000, ...patch })

describe('Jellyfin rows', () => {
  it('plays matched movies and episodes and leaves unmatched ones to Jellyfin', () => {
    expect(jellyfinTarget(jellyfin({ movieId: 'm1' }))).toEqual({ kind: 'movie', id: 'm1' })
    expect(jellyfinTarget(jellyfin({ kind: 'episode', seriesId: 's1', episodeId: 'e1' }))).toEqual({ kind: 'episode', seriesId: 's1', episodeId: 'e1' })
    expect(jellyfinTarget(jellyfin({ kind: 'episode', seriesId: 's1' }))).toBeNull()
    expect(jellyfinTarget(jellyfin({}))).toBeNull()
  })

  it('names an episode by its series with the code and title under it', () => {
    expect(jellyfinLabel(jellyfin({ kind: 'episode', title: 'Pilot', seriesTitle: 'Severance', season: 1, episode: 2 }))).toEqual({ title: 'Severance', detail: 'S01E02 · Pilot' })
    expect(jellyfinLabel(jellyfin({}))).toEqual({ title: 'Heat', detail: '' })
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

  it('moves a known row from a progress event and asks for a reload otherwise', () => {
    const jobs = [job({})]
    expect(withProgress(jobs, { topic: 'downloads', id: 'u1', state: 'downloading', percent: 60, bytesPerSecond: 70, remainingSeconds: 6 })?.[0]).toMatchObject({ bytesDone: 600, bytesPerSecond: 70 })
    expect(withProgress([torrent({})], { topic: 'torrents', id: 't1', state: 'downloading', percent: 80, bytesPerSecond: 9, remainingSeconds: 2 })?.[0]).toMatchObject({ bytesDone: 800, downloadRate: 9, etaSeconds: 2 })
    expect(withProgress(jobs, { topic: 'downloads', id: 'other', state: 'downloading', percent: 60, bytesPerSecond: 70, remainingSeconds: 6 })).toBeUndefined()
    expect(withProgress([job({ bytesTotal: 0 })], { topic: 'downloads', id: 'u1', state: 'downloading', percent: 60, bytesPerSecond: 70, remainingSeconds: 6 })).toBeUndefined()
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
      ['failures', '1 more failed download', 'Open Downloads to retry them.'],
    ])
    expect(items).toHaveLength(shownFailures + 1)
    expect(items[0].href).toEqual({ pathname: '/downloads/[protocol]/[id]', params: { protocol: 'usenet', id: 'c' } })
  })

  it('is empty when nothing needs anyone', () => {
    expect(attentionItems({ alerts: [], jobs: [job({})], torrents: [torrent({})] })).toEqual([])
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

  it('shows the library state when a title is not simply there', () => {
    expect(movieStatus(movie({}))).toBeNull()
    expect(movieStatus(movie({ status: 'downloading', progress: 40 }))).toEqual(statuses.downloading(40))
    expect(movieStatus(movie({ status: 'wanted' }))).toEqual(statuses.missing)
    expect(movieStatus(movie({ status: 'missing' }))).toEqual(statuses.comingSoon())
    expect(movieStatus(movie({ monitored: false }))).toEqual(statuses.unmonitored)
    expect(movieStatus(movie({ status: 'import-failed' }))).toEqual(statuses.failed())
    expect(seriesStatus(show({}))).toBeNull()
    expect(seriesStatus(show({ wanted: 2 }))).toEqual(statuses.missing)
    expect(seriesStatus(show({ downloaded: 0 }))).toEqual(statuses.comingSoon())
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

  it('says how each request is going in the web app’s words', () => {
    expect(requestStatus(request({})).label).toBe('Waiting for review')
    expect(requestStatus(request({ status: 'approving', delivery: { phase: '', available: false, message: 'no profile' } })).label).toBe('Approval failed')
    expect(requestStatus(request({ status: 'approved', delivery: { phase: 'downloading', available: false, progress: 0.42 } }))).toEqual(statuses.downloading(42))
    expect(requestStatus(request({ status: 'approved', delivery: { phase: 'searching', available: false } })).label).toBe('Searching')
    expect(requestStatus(request({ status: 'approved' })).label).toBe('Approved')
    expect(requestStatus(request({ status: 'rejected' })).label).toBe('Declined')
  })
})
