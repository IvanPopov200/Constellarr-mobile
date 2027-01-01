import type { MediaFile, Movie, Release } from '@/api/movies'
import type { Stream } from '@/api/subtitles'
import type { Episode, Series } from '@/api/tv'
import { statuses } from '@/ui/status'

import {
  arrange,
  bestFile,
  canGrab,
  episodeState,
  grabMessage,
  indexerWarning,
  liveProgress,
  movieCard,
  movieState,
  movieStatus,
  releaseDay,
  releaseFacts,
  seasonState,
  seasons,
  seriesCard,
  seriesState,
  streamSummary,
  subtitleLabel,
  upcomingDay,
  withTransfer,
} from './library-model'

// The status primitive animates with Reanimated, which has no native side under Jest.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const file = (score: number, extra: Partial<MediaFile> = {}): MediaFile => ({ rootId: 'r', path: `/m/${score}.mkv`, size: score * 1000, quality: '1080p', score, importedAt: '2026-01-01T00:00:00Z', ...extra })

const metadata = { type: 'movie', votes: 0, runtime: 170, languages: null, countries: null, certification: 'R', plot: '', title: 'Heat', imdbId: 'tt0113277', year: 1995, released: '15 Dec 1995', rating: 8.3, poster: '', genres: ['Crime'], directors: ['Michael Mann'], cast: ['Al Pacino'] }
const movie = (extra: Partial<Movie> = {}) => ({ id: 'm1', metadata, monitored: true, files: null, status: 'available', addedAt: '2026-01-01T00:00:00Z', error: '', collection: '', tags: null, ...extra }) as unknown as Movie
const episode = (extra: Partial<Episode> = {}) => ({ id: 'e1', season: 1, number: 1, airDate: '2020-01-01', monitored: true, files: null, status: 'available', error: '', ...extra }) as Episode
const series = (extra: Partial<Series> = {}) => ({ id: 's1', metadata, monitored: true, status: 'available', downloaded: 3, total: 3, wanted: 0, error: '', addedAt: '2026-01-01T00:00:00Z', tags: null, ...extra }) as unknown as Series

describe('movie state', () => {
  it.each([
    ['available', true, 'downloaded'],
    ['available', false, 'unmonitored'],
    ['cutoff-unmet', true, 'upgrade'],
    ['wanted', true, 'missing'],
    ['missing', true, 'soon'],
    ['unmonitored', false, 'unmonitored'],
    ['queued', true, 'downloading'],
    ['downloading', true, 'downloading'],
    ['importing', true, 'importing'],
    ['paused', true, 'paused'],
    ['import-failed', true, 'failed'],
    ['failed', true, 'failed'],
  ])('reads server status %s (monitored %s) as %s', (status, monitored, state) => {
    expect(movieState(movie({ status, monitored }))).toBe(state)
  })

  it('falls back on the files for a status it does not know', () => {
    expect(movieState(movie({ status: 'cancelled', files: [file(1)] }))).toBe('downloaded')
    expect(movieState(movie({ status: 'cancelled', files: [file(1, { missing: true })] }))).toBe('missing')
    expect(movieState(movie({ status: 'cancelled', monitored: false }))).toBe('unmonitored')
  })

  it('labels with the shared vocabulary, including progress, the release day, and the reason', () => {
    expect(movieStatus(movie({ status: 'downloading', progress: 42.7 }))).toEqual(statuses.downloading(42))
    expect(movieStatus(movie({ status: 'failed', error: 'no space left' }))).toEqual(statuses.failed('No space left'))
    expect(movieStatus(movie({ status: 'failed', error: 'damaged blocks exceed 3 available PAR2 repair blocks' }))).toEqual(
      statuses.failed('Too many articles are missing for PAR2 repair to rebuild this release.'),
    )
    // Released long ago but below the minimum availability: coming soon without a past date.
    expect(movieStatus(movie({ status: 'missing' }))).toEqual(statuses.comingSoon(null))
  })
})

describe('release days', () => {
  it.each([
    ['2026-12-08', '2026-12-08'],
    ['2026-12-08T00:00:00Z', '2026-12-08'],
    ['08 Dec 2026', '2026-12-08'],
    ['8 dec 2026', '2026-12-08'],
    ['Jan 2, 2027', '2027-01-02'],
    ['2027/01/02', '2027-01-02'],
    ['2027-01', '2027-01'],
    ['2027', '2027'],
    ['2027-13', null],
    ['31 Feb 2027', null],
    ['Foo 2, 2027', null],
    ['N/A', null],
    ['', null],
  ])('reads %s as %s', (value, day) => {
    expect(releaseDay(value)).toBe(day)
  })

  it('keeps only days from today on', () => {
    const now = new Date(2026, 11, 8, 15)
    expect(upcomingDay('2026-12-08', now)).toBe('2026-12-08')
    expect(upcomingDay('2026-12-09', now)).toBe('2026-12-09')
    expect(upcomingDay('2026-12-07', now)).toBeNull()
    expect(upcomingDay('', now)).toBeNull()
  })
})

describe('series and episodes', () => {
  it.each([
    [{ status: 'downloading' }, 'downloading'],
    [{ status: 'failed' }, 'failed'],
    [{ monitored: false }, 'unmonitored'],
    [{ wanted: 2, downloaded: 1 }, 'missing'],
    // Every episode has a file, so what it wants are upgrades.
    [{ wanted: 2 }, 'upgrade'],
    [{ wanted: 2, downloaded: 1, missing: 0 }, 'upgrade'],
    [{ wanted: 2, downloaded: 1, missing: 1 }, 'missing'],
    [{ status: 'cutoff-unmet' }, 'upgrade'],
    [{}, 'downloaded'],
    [{ downloaded: 0, status: 'missing' }, 'soon'],
  ] as const)('reads series %j as %s', (extra, state) => {
    expect(seriesState(series(extra))).toBe(state)
  })

  it('tells missing episodes from upgrades by the episodes when the detail has them', () => {
    expect(seriesState(series({ wanted: 1, downloaded: 1, total: 2, episodes: [episode(), episode({ status: 'cutoff-unmet' }), episode({ status: 'missing' })] }))).toBe('upgrade')
    expect(seriesState(series({ wanted: 1, episodes: [episode(), episode({ status: 'wanted' })] }))).toBe('missing')
  })

  it.each([
    [{ status: 'available' }, 'downloaded'],
    [{ status: 'wanted' }, 'missing'],
    [{ status: 'missing' }, 'soon'],
    [{ status: 'unmonitored' }, 'unmonitored'],
    [{ status: 'import-failed' }, 'failed'],
    [{ status: 'cancelled', files: [file(1)] }, 'downloaded'],
    [{ status: 'cancelled', monitored: false }, 'unmonitored'],
  ] as [Partial<Episode>, string][])('reads episode %j as %s', (extra, state) => {
    expect(episodeState(episode(extra))).toBe(state)
  })

  it('gives a season the state that most needs attention', () => {
    expect(seasonState([episode(), episode({ status: 'wanted' }), episode({ status: 'missing' })])).toBe('missing')
    expect(seasonState([episode(), episode({ status: 'missing' })])).toBe('soon')
    expect(seasonState([episode(), episode({ status: 'downloading' }), episode({ status: 'failed' })])).toBe('downloading')
    expect(seasonState([episode({ status: 'unmonitored' })])).toBe('unmonitored')
  })

  it('groups episodes by season in order with specials last', () => {
    const grouped = seasons([episode({ id: 'a', season: 2, number: 2 }), episode({ id: 'b', season: 0, number: 1 }), episode({ id: 'c', season: 2, number: 1 }), episode({ id: 'd', season: 1, number: 1 })])
    expect(grouped.map(({ season, episodes }) => [season, episodes.map((item) => item.id)])).toEqual([
      [1, ['d']],
      [2, ['c', 'a']],
      [0, ['b']],
    ])
  })
})

describe('library grid', () => {
  const cards = [
    movieCard(movie({ id: 'a', metadata: { ...metadata, title: 'Alien', year: 1979, released: '1979-05-25', rating: 8.5 }, addedAt: '2026-03-01T00:00:00Z', files: [file(5)] })),
    movieCard(movie({ id: 'b', metadata: { ...metadata, title: 'Brazil', year: 1985, released: '', rating: null }, status: 'wanted', addedAt: '2026-01-01T00:00:00Z' })),
    movieCard(movie({ id: 'c', metadata: { ...metadata, title: 'casino', year: 1995, released: '1995-11-22', rating: 8.2 }, status: 'failed', addedAt: '2026-02-01T00:00:00Z', files: [file(9)] })),
  ]
  const ids = (list: { id: string }[]) => list.map((card) => card.id)

  it.each([
    ['added', ['a', 'c', 'b']],
    ['title', ['a', 'b', 'c']],
    ['released', ['c', 'a', 'b']],
    ['rating', ['a', 'c', 'b']],
    ['size', ['c', 'a', 'b']],
  ] as const)('sorts by %s with unknown values last', (sort, order) => {
    expect(ids(arrange(cards, { query: '', filter: 'all', sort }))).toEqual(order)
  })

  it('filters by state group and searches every word', () => {
    expect(ids(arrange(cards, { query: '', filter: 'missing', sort: 'title' }))).toEqual(['b', 'c'])
    expect(ids(arrange(cards, { query: '', filter: 'downloaded', sort: 'title' }))).toEqual(['a'])
    expect(ids(arrange(cards, { query: ' pacino  1995 ', filter: 'all', sort: 'title' }))).toEqual(['c'])
    expect(ids(arrange(cards, { query: 'nothing', filter: 'all', sort: 'title' }))).toEqual([])
  })

  it('sorts year-only and month-only release dates instead of dropping them', () => {
    const dated = [movieCard(movie({ id: 'y', metadata: { ...metadata, released: '2027' } })), movieCard(movie({ id: 'm', metadata: { ...metadata, released: '2027-03' } })), movieCard(movie({ id: 'n', metadata: { ...metadata, released: 'Jan 2, 2027' } }))]
    expect(ids(arrange(dated, { query: '', filter: 'all', sort: 'released' }))).toEqual(['m', 'n', 'y'])
  })

  it('dates a series without a release day by its year', () => {
    expect(seriesCard(series({ metadata: { ...metadata, released: '', year: 2008 } as Series['metadata'] })).released).toBe('2008-01-01')
  })
})

describe('transfers', () => {
  it('records a percentage only for a downloading movie and only when its whole number moves', () => {
    const list = [movie({ id: 'a', jobId: 'j1', status: 'downloading', progress: 10 }), movie({ id: 'b', jobId: 'j2', status: 'importing' })]
    const transfer = { topic: 'downloads', id: 'j1', state: 'downloading', percent: 55.9, bytesPerSecond: 1, remainingSeconds: 1 } as const
    const none = {}
    const moved = withTransfer(none, list, transfer)
    expect(moved).toEqual({ j1: 55 })
    // The same object back means React keeps the state and nothing re-renders.
    expect(withTransfer(moved, list, { ...transfer, percent: 55.2 })).toBe(moved)
    expect(withTransfer(none, list, { ...transfer, id: 'other' })).toBe(none)
    expect(withTransfer(none, list, { ...transfer, id: 'j2' })).toBe(none)
  })

  it('can be played once any of it is on disk, whatever it still waits for', () => {
    expect(movieCard(movie({ status: 'downloading', files: [file(5)] })).playable).toBe(true)
    expect(movieCard(movie({ status: 'available', files: [{ ...file(5), missing: true }] })).playable).toBe(false)
    expect([seriesCard(series({ downloaded: 1 })).playable, seriesCard(series({ downloaded: 0 })).playable]).toEqual([true, false])
  })

  it('shows the live percentage only on the movie downloading through that job', () => {
    expect(liveProgress(movie({ jobId: 'j1', status: 'downloading', progress: 10 }), { j1: 55 })).toBe(55)
    expect(liveProgress(movie({ jobId: 'j1', status: 'downloading', progress: 10 }), {})).toBe(10)
    expect(liveProgress(movie({ jobId: 'j1', status: 'importing' }), { j1: 99 })).toBeUndefined()
    expect(movieCard(movie({ jobId: 'j1', status: 'downloading' })).job).toBe('j1')
    expect(movieCard(movie({ jobId: 'j1', status: 'importing' })).job).toBeUndefined()
  })

  it('picks the highest-scoring copy on disk', () => {
    expect(bestFile([file(3), file(9, { missing: true }), file(5)])?.score).toBe(5)
    expect(bestFile(null)).toBeNull()
  })
})

describe('confirmations', () => {
  it('warns when indexers failed, so partial results are not taken for all there is', () => {
    expect(indexerWarning([])).toBeNull()
    expect(indexerWarning([{ indexer: 'NZBGeek', error: 'timed out' }])).toBe('Not every indexer answered, so results may be missing. NZBGeek: timed out.')
    expect(indexerWarning([{ indexer: 'Drunken', error: 'rate limited', until: new Date(Date.now() + 3 * 3_600_000).toISOString() }])).toMatch(/Drunken: rate limited, tried again in 3h\.$/)
  })

  const release = (allowed: boolean, extra: Partial<Release> = {}) =>
    ({ id: 'r', title: 'Heat.1995.1080p', size: 8 * 1024 ** 3, published: '', protocol: 'torrent', seeders: 12, decision: { allowed, reasons: allowed ? null : ['below cutoff', 'wrong language'], details: { quality: '1080p' } }, ...extra }) as Release

  it('names the release, its size, and the transfer, and why the profile rejects it', () => {
    expect(grabMessage(release(true))).toBe('Heat.1995.1080p (8.0 GB) will download through the torrent client.')
    expect(grabMessage(release(false, { protocol: 'usenet' }))).toBe('Heat.1995.1080p (8.0 GB) will download through Usenet. It does not meet the quality profile (below cutoff, wrong language).')
    expect(releaseFacts(release(true, { pack: true }))).toBe('1080p · 8.0 GB · Pack · Torrent · 12 seeders')
  })

  it('lets a rejected release through only when the server allows an override', () => {
    expect(canGrab(release(false))).toBe(true)
    expect(canGrab(release(false, { overridable: false }))).toBe(false)
    expect(canGrab(release(true, { overridable: false }))).toBe(true)
  })

  it('warns about the full pack and existing files before a manual grab', () => {
    expect(grabMessage(release(true, { episodeIds: ['e1', 'e2'] }), true)).toMatch(/covers 2 episodes.*may replace existing files\.$/)
    expect(grabMessage(release(true), true, true)).toMatch(/may replace existing files, which are then permanently deleted\.$/)
  })
})

it('ignores unmonitored gaps and includes monitored specials in the wanted count', () => {
  expect(seriesState(series({ wanted: 1, missing: 3, wantedMissing: 0 }))).toBe('upgrade')
  expect(seriesState(series({ wanted: 1, missing: 0, wantedMissing: 1 }))).toBe('missing')
})

describe('streams and subtitles', () => {
  const stream = (extra: Partial<Stream>): Stream => ({ index: 0, type: 'audio', codec: 'eac3', language: 'eng', title: '', forced: false, hi: false, default: false, ...extra })

  it('summarises audio and embedded subtitles', () => {
    const streams = [stream({ channels: 6 }), stream({ language: 'jpn', codec: 'aac', channels: 2 }), stream({ type: 'subtitle', codec: 'subrip', language: 'fre', forced: true }), stream({ type: 'subtitle', language: '' })]
    expect(streamSummary(streams, 'audio')).toBe('ENG EAC3 5.1, JPN AAC 2.0')
    expect(streamSummary(streams, 'subtitle')).toBe('FRE Forced, Unknown')
  })

  it('labels a subtitle variant', () => {
    expect(subtitleLabel({ language: 'en', forced: false, hi: true })).toBe('EN · HI')
  })
})
