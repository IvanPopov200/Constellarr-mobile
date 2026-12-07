import type { MediaFile, Movie, Release } from '@/api/movies'
import type { Stream } from '@/api/subtitles'
import type { Episode, Series } from '@/api/tv'
import { statuses } from '@/ui/status'

import { arrange, bestFile, canGrab, grabMessage, releaseFacts, removalMessage, streamSummary, subtitleLabel, episodeState, movieCard, movieState, movieStatus, releaseDay, seasonState, seasons, seriesCard, seriesState, upcomingDay, withTransfer } from './library-model'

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
    expect(movieStatus(movie({ status: 'failed', error: 'no space left' }))).toEqual(statuses.failed('no space left'))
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
    [{ wanted: 2 }, 'missing'],
    [{ status: 'cutoff-unmet' }, 'upgrade'],
    [{}, 'downloaded'],
    [{ downloaded: 0, status: 'missing' }, 'soon'],
  ] as const)('reads series %j as %s', (extra, state) => {
    expect(seriesState(series(extra))).toBe(state)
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

  it('dates a series without a release day by its year', () => {
    expect(seriesCard(series({ metadata: { ...metadata, released: '', year: 2008 } as Series['metadata'] })).released).toBe('2008-01-01')
  })
})

describe('transfers', () => {
  it('moves only the downloading movie the transfer belongs to and keeps the list otherwise', () => {
    const list = [movie({ id: 'a', jobId: 'j1', status: 'downloading', progress: 10 }), movie({ id: 'b', jobId: 'j2', status: 'importing' })]
    const transfer = { topic: 'downloads', id: 'j1', state: 'downloading', percent: 55.9, bytesPerSecond: 1, remainingSeconds: 1 } as const
    expect(withTransfer(list, transfer).map((item) => item.progress)).toEqual([55, undefined])
    expect(withTransfer(list, { ...transfer, id: 'other' })).toBe(list)
    expect(withTransfer(list, { ...transfer, id: 'j2' })[1].progress).toBeUndefined()
  })

  it('picks the highest-scoring copy on disk', () => {
    expect(bestFile([file(3), file(9, { missing: true }), file(5)])?.score).toBe(5)
    expect(bestFile(null)).toBeNull()
  })
})

describe('confirmations', () => {
  it('says whether files stay and how much is deleted', () => {
    expect(removalMessage('Heat', [file(1)], false)).toBe('Heat leaves the library and is no longer searched for. Running downloads are left alone. Its files stay on disk.')
    expect(removalMessage('Heat', [file(1024), file(1024)], true)).toMatch(/Its 2 files \(2\.0 MB\) and their subtitles move to the \.recycle folder/)
    expect(removalMessage('Heat', [file(1024)], true)).toMatch(/Its file \(.* KB\) and their subtitles/)
  })

  const release = (allowed: boolean, extra: Partial<Release> = {}) =>
    ({ id: 'r', title: 'Heat.1995.1080p', size: 8 * 1024 ** 3, published: '', protocol: 'torrent', seeders: 12, decision: { allowed, reasons: allowed ? null : ['below cutoff', 'wrong language'], details: { quality: '1080p' } }, ...extra }) as Release

  it('names the release, its size, and the transfer, and why the profile rejects it', () => {
    expect(grabMessage(release(true))).toBe('Heat.1995.1080p (8.0 GB) will download through the torrent client.')
    expect(grabMessage(release(false, { protocol: 'usenet' }))).toBe('Heat.1995.1080p (8.0 GB) will download through Usenet. It does not meet the quality profile: below cutoff; wrong language.')
    expect(releaseFacts(release(true, { pack: true }))).toBe('1080p · 8.0 GB · Season pack · 12 seeders')
  })

  it('lets a rejected release through only when the server allows an override', () => {
    expect(canGrab(release(false))).toBe(true)
    expect(canGrab(release(false, { overridable: false }))).toBe(false)
    expect(canGrab(release(true, { overridable: false }))).toBe(true)
  })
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
