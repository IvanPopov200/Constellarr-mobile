import type { Job, JobLink, TorrentJob } from '@/api/downloads'
import { buildQueue, fromJob, fromTorrent, linkLabel, patchJobs, patchTorrents, sentence, shownHistory } from '@/features/downloads/transfers'

// The status primitive animates live work; these tests only read its words.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const job = (overrides: Partial<Job> = {}): Job => ({
  id: 'u1',
  protocol: 'usenet',
  releaseId: 'r1',
  title: 'Heat.1995.1080p',
  status: 'downloading',
  bytesDone: 250,
  bytesTotal: 1000,
  segmentsDone: 0,
  segmentsTotal: 0,
  missingSegments: 0,
  bytesPerSecond: 50,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:05:00Z',
  files: [],
  ...overrides,
})

const torrent = (overrides: Partial<TorrentJob> = {}): TorrentJob => ({
  id: 't1',
  infoHash: 'abc',
  name: 'Show.S01E02',
  source: 'torznab',
  status: 'downloading',
  private: false,
  bytesDone: 500,
  bytesTotal: 1000,
  uploaded: 0,
  downloadRate: 100,
  uploadRate: 0,
  ratio: 0,
  peers: 3,
  seeds: 2,
  piecesDone: 0,
  piecesTotal: 0,
  etaSeconds: 5,
  seedRatioLimit: 0,
  seedTimeLimitMinutes: 0,
  seedRule: 'either',
  seedingElapsedSeconds: 0,
  addedAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-01T09:05:00Z',
  files: [],
  ...overrides,
})

const movie: JobLink = { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'imported' }

describe('fromJob', () => {
  it('shows a running download with its percent, speed, and time left', () => {
    const transfer = fromJob(job(), false)
    expect(transfer).toMatchObject({ group: 'active', percent: 25, status: { label: 'Downloading 25%', tone: 'signal', live: true }, remainingSeconds: 15 })
    expect(transfer.actions).toEqual(['pause', 'cancel'])
  })

  it('holds waiting and running work while the queue is paused, but not processing', () => {
    expect(fromJob(job(), true).status.label).toBe('Held')
    expect(fromJob(job({ status: 'queued' }), true).status.label).toBe('Held')
    expect(fromJob(job({ status: 'repairing' }), true).status).toEqual({ label: 'Repairing', tone: 'signal', live: true })
  })

  it('says who paused it and offers resume', () => {
    const transfer = fromJob(job({ status: 'paused', pauseReason: 'manual' }), false)
    expect(transfer.status.label).toBe('Paused by you')
    expect(transfer.actions).toEqual(['resume', 'cancel'])
  })

  it('puts a failure in front with its reason in full and a retry', () => {
    const transfer = fromJob(job({ status: 'failed', error: 'missing segment(s); retry the download' }), false)
    expect(transfer).toMatchObject({ group: 'attention', percent: null, error: 'Missing segment(s)' })
    expect(transfer.status).toEqual({ label: 'Failed — Missing segment(s)', tone: 'destructive' })
    expect(transfer.actions).toEqual(['retry', 'dismiss'])
  })

  it('files a replaced failure under history, quietly', () => {
    const transfer = fromJob(job({ status: 'failed', replaced: true }), false)
    expect(transfer).toMatchObject({ group: 'finished', status: { label: 'Failed', tone: 'faint' } })
    expect(transfer.actions).toEqual([])
  })

  it('keeps a finished download in the queue until the library imports it', () => {
    expect(fromJob(job({ status: 'completed', link: { ...movie, import: 'pending' } }), false)).toMatchObject({ group: 'active', percent: 100, status: { label: 'Importing' } })
    expect(fromJob(job({ status: 'completed', link: { ...movie, import: 'failed' } }), false)).toMatchObject({ group: 'attention', error: 'The library could not import this download.' })
    expect(fromJob(job({ status: 'completed', link: movie }), false)).toMatchObject({ group: 'finished', percent: null, title: 'Heat', status: { label: 'Finished' } })
  })

  it('falls back to segments when the size is not known yet', () => {
    expect(fromJob(job({ bytesTotal: 0, bytesDone: 0, segmentsDone: 3, segmentsTotal: 4 }), false).percent).toBe(75)
  })
})

describe('fromTorrent', () => {
  it('uses the engine time left and the release name when added by hand', () => {
    expect(fromTorrent(torrent(), false)).toMatchObject({ title: 'Show.S01E02', percent: 50, remainingSeconds: 5, bytesPerSecond: 100, actions: ['pause', 'cancel'] })
  })

  it('keeps seeding torrents in the queue with remove instead of cancel', () => {
    const transfer = fromTorrent(torrent({ status: 'seeding', link: movie }), false)
    expect(transfer).toMatchObject({ group: 'active', percent: 100, status: { label: 'Seeding', tone: 'neutral' } })
    expect(transfer.actions).toEqual(['pause', 'remove', 'delete'])
  })

  it('reports extraction and a failed import from processing', () => {
    expect(fromTorrent(torrent({ status: 'seeding', processing: { state: 'running' } }), true).status).toEqual({ label: 'Extracting', tone: 'signal', live: true })
    const failed = fromTorrent(torrent({ status: 'completed', processing: { state: 'failed', error: 'unrar failed' } }), false)
    expect(failed).toMatchObject({ group: 'attention', error: 'Unrar failed' })
    expect(failed.actions).toEqual(['retry', 'remove', 'delete'])
  })

  it('names metadata and checking stages', () => {
    expect(fromTorrent(torrent({ status: 'metadata' }), false).status.label).toBe('Finding metadata')
    expect(fromTorrent(torrent({ status: 'checking' }), false).status.label).toBe('Checking')
  })
})

describe('buildQueue', () => {
  it('keeps queue order by when each was added, and history latest first', () => {
    const queue = buildQueue(
      [job({ id: 'late', createdAt: '2026-12-02T00:00:00Z' }), job({ id: 'old', status: 'completed', finishedAt: '2026-12-01T00:00:00Z' })],
      [torrent({ id: 'early', addedAt: '2026-11-30T00:00:00Z' }), torrent({ id: 'new', status: 'cancelled', completedAt: undefined, updatedAt: '2026-12-03T00:00:00Z' })],
    )
    expect(queue.active.map((transfer) => transfer.id)).toEqual(['early', 'late'])
    expect(queue.finished.map((transfer) => transfer.id)).toEqual(['new', 'old'])
  })

  it('does not reorder a row when it pauses', () => {
    const jobs = [job({ id: 'a', createdAt: '2026-12-01T00:00:00Z' }), job({ id: 'b', createdAt: '2026-12-02T00:00:00Z' })]
    const paused = jobs.map((item) => (item.id === 'a' ? { ...item, status: 'paused' as const } : item))
    expect(buildQueue(paused).active.map((transfer) => transfer.id)).toEqual(['a', 'b'])
  })

  it('shows only recent history', () => {
    const finished = Array.from({ length: shownHistory + 5 }, (_, index) => job({ id: `f${index}`, status: 'completed' }))
    expect(buildQueue(finished).finished).toHaveLength(shownHistory)
  })
})

describe('progress events', () => {
  const event = (id: string, topic: 'downloads' | 'torrents' = 'downloads') => ({ topic, id, state: 'downloading', percent: 60.4, bytesPerSecond: 80, remainingSeconds: 5 })

  it('moves one Usenet row and leaves the rest', () => {
    const jobs = [job(), job({ id: 'u2' })]
    const next = patchJobs(jobs, event('u1'))!
    expect(next[0]).toMatchObject({ bytesDone: 604, bytesPerSecond: 80 })
    expect(next[1]).toBe(jobs[1])
    expect(jobs[0].bytesDone).toBe(250)
  })

  it('moves a torrent with its own time left', () => {
    expect(patchTorrents([torrent()], event('t1', 'torrents'))![0]).toMatchObject({ bytesDone: 604, downloadRate: 80, etaSeconds: 5 })
  })

  it('asks for a reload when the row is unknown or has no size yet', () => {
    expect(patchJobs([job()], event('missing'))).toBeUndefined()
    expect(patchJobs([job({ bytesTotal: 0 })], event('u1'))).toBeUndefined()
  })
})

describe('labels', () => {
  it('names episodes by code and runs as a range', () => {
    const show: JobLink = { mediaType: 'tv', libraryId: 's1', title: 'The Show', import: 'pending' }
    expect(linkLabel({ ...show, episodes: [{ season: 1, episode: 2 }] })).toBe('The Show · S01E02')
    expect(linkLabel({ ...show, episodes: [1, 2, 3].map((episode) => ({ season: 1, episode })) })).toBe('The Show · S01E01–E03')
    expect(linkLabel({ ...show, episodes: [{ season: 1, episode: 1 }, { season: 2, episode: 1 }] })).toBe('The Show · 2 episodes')
    expect(linkLabel({ mediaType: 'music', libraryId: 'a1', title: 'Album', artist: 'Artist', import: 'pending' })).toBe('Artist – Album')
  })

  it('turns server errors into sentences', () => {
    expect(sentence('par2 failed; retry the download')).toBe('Par2 failed')
  })
})
