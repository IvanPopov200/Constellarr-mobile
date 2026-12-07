import { ApiError } from '@/api/client'
import type { Job } from '@/api/downloads'
import type { MediaFile, Movie, Release } from '@/api/movies'
import type { Sidecar, Stream } from '@/api/subtitles'
import type { Episode, Series } from '@/api/tv'
import { statuses } from '@/ui/status'

import {
  arrange,
  autoSearchWarning,
  bestFile,
  canGrab,
  describeAutoSearch,
  episodeState,
  episodesMonitorWarning,
  grabMessage,
  indexerWarning,
  isConflict,
  liveProgress,
  movieCard,
  movieMonitorWarning,
  movieState,
  movieStatus,
  refreshWarning,
  releaseDay,
  releaseFacts,
  removalMessage,
  seasonState,
  seasons,
  seriesCard,
  seriesState,
  streamSummary,
  subtitleLabel,
  subtitleReplacement,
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
  it('says whether files stay and how much is deleted', () => {
    expect(removalMessage('Heat', [file(1)], false)).toBe('Heat leaves the library and is no longer searched for. Running downloads are left alone. Its files stay on disk.')
    expect(removalMessage('Heat', [file(1024), file(1024, { path: '/m/extended.mkv' })], true)).toMatch(/Its 2 files \(2\.0 MB\) and their subtitles move to the \.recycle folder/)
    expect(removalMessage('Heat', [file(1024)], true)).toMatch(/Its file \(.* KB\) and their subtitles/)
  })

  it('counts a file shared by several episodes once and names what moves with it', () => {
    const shared = file(1024, { path: '/tv/S01E01-E02.mkv' })
    expect(removalMessage('Show', [shared, shared, file(1024, { rootId: 'other', path: '/tv/S01E01-E02.mkv' })], true, 'their subtitles and .nfo metadata files')).toMatch(
      /Its 2 files \(2\.0 MB\) and their subtitles and \.nfo metadata files move/,
    )
  })

  it('asks before monitoring that can queue downloads, and only then', () => {
    expect(movieMonitorWarning(movie({ autoDownload: true }), true)).toMatch(/^Heat will be searched for .* may then queue a download automatically/)
    expect(movieMonitorWarning(movie({ autoDownload: false }), true)).toBeNull()
    expect(movieMonitorWarning(movie({ autoDownload: true }), false)).toBeNull()
    expect(episodesMonitorWarning('Show Season 2', true, true)).toMatch(/^Show Season 2: aired episodes without a file, or below the quality cutoff, will be searched for/)
    // Episodes of an unmonitored series are never searched for.
    expect(episodesMonitorWarning('Show Season 2', false, true)).toBeNull()
    expect(episodesMonitorWarning('Show Season 2', true, false)).toBeNull()
  })

  it('asks before every refresh of a series that downloads automatically, including today’s episode of a series monitoring only future ones', () => {
    const monitoring = (monitorMode: string, extra: object = {}) => ({ monitored: true, autoDownload: true, monitorMode, ...extra })
    expect(refreshWarning(monitoring('all'))).toMatch(/^Episodes listed since the last refresh that have already aired will be monitored and searched for\. .*queue a download/)
    expect(refreshWarning(monitoring('future'))).toMatch(/^Episodes listed since the last refresh that air today will be monitored/)
    // Under None or Existing, an episode monitored by hand can still get an aired date from the refresh.
    expect(refreshWarning(monitoring('none'))).toMatch(/^A refresh can also change air dates, and monitored episodes that have then aired without a file will be searched for\. .*queue a download/)
    expect(refreshWarning(monitoring('existing'))).toMatch(/^A refresh can also change air dates/)
    expect(refreshWarning(monitoring('all'))).toMatch(/A refresh can also change air dates/)
    expect(refreshWarning(monitoring('all', { monitored: false }))).toBeNull()
    expect(refreshWarning(monitoring('all', { autoDownload: false }))).toBeNull()
  })

  it('warns when indexers failed, so partial results are not taken for all there is', () => {
    expect(indexerWarning([])).toBeNull()
    expect(indexerWarning([{ indexer: 'NZBGeek', error: 'timed out' }])).toBe('Not every indexer answered, so results may be missing. NZBGeek: timed out.')
    expect(indexerWarning([{ indexer: 'Drunken', error: 'rate limited', until: new Date(Date.now() + 3 * 3_600_000).toISOString() }])).toMatch(/Drunken: rate limited, tried again in 3h\.$/)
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

  it('warns before automatic searches and notes when existing files may be replaced', () => {
    expect(autoSearchWarning('Heat', 'movie', false)).toMatch(/immediately start downloading the best release/)
    expect(autoSearchWarning('Heat', 'movie', true)).toMatch(/best upgrade.*may replace its existing file/)
    expect(autoSearchWarning('Show', 'series', false)).toMatch(/monitored, aired episodes of Show/)
    expect(autoSearchWarning('Show Season 1', 'season', true)).toMatch(/may replace existing episode files/)
    expect(autoSearchWarning('Show S01E01', 'episode', true)).toMatch(/may replace its existing file/)
  })

  it('summarizes automatic movie and TV search outcomes and recognizes 409 conflicts', () => {
    const job = (title: string) => ({ id: title, title }) as Job
    expect(describeAutoSearch({ grabbed: 1, jobs: [job('Heat.1995.1080p')], considered: 3, failures: [] })).toEqual({
      tone: 'success',
      title: 'Download started',
      message: 'Heat.1995.1080p is now queued to download.',
      warning: null,
    })
    expect(
      describeAutoSearch({
        grabbed: 4,
        jobs: [job('S01E01'), job('S01E02'), job('S01E03'), job('S01E04')],
        considered: 8,
        reason: 'Stopped early; episodes still wanted: 1.',
        failures: [{ indexer: 'NZBGeek', error: 'timed out' }],
      }),
    ).toEqual({
      tone: 'success',
      title: 'Downloads started',
      message: 'Queued 4 downloads: S01E01, S01E02, S01E03 and 1 more. Stopped early; episodes still wanted: 1.',
      warning: 'Not every indexer answered, so results may be missing. NZBGeek: timed out.',
    })
    expect(describeAutoSearch({ grabbed: 0, jobs: [], considered: 2, reason: 'None fit.', failures: [] })).toEqual({
      tone: 'info',
      title: 'No release grabbed',
      message: 'Considered 2 releases. None fit.',
      warning: null,
    })
    expect(describeAutoSearch({ grabbed: 0, jobs: [], considered: 0, reason: 'The current file already meets the quality profile.', failures: [] })).toEqual({
      tone: 'info',
      title: 'No release grabbed',
      message: 'The current file already meets the quality profile.',
      warning: null,
    })
    expect(isConflict(new ApiError('invalid', 'busy', 409))).toBe(true)
    expect(isConflict(new ApiError('invalid', 'bad', 400))).toBe(false)
    expect(isConflict(new Error('nope'))).toBe(false)
  })
})

describe('subtitle downloads', () => {
  const sidecar = (extra: Partial<Sidecar>): Sidecar => ({ path: 'Heat/Heat.en.srt', language: 'en', format: 'srt', forced: false, hi: false, source: 'manual', size: 1, updatedAt: '', ...extra })
  const result = { providerId: 'os', providerName: 'OpenSubtitles', fileId: '1', language: 'EN', format: 'srt', forced: false, hi: false, downloads: 1, release: '', fileName: '', score: 0 }
  const rule = 'If a file with exactly the same name is already there, the new one replaces it, and the old one moves to the .recycle folder inside the library folder.'
  it('says subtitles of the same kind are there without naming a file the server may not write to', () => {
    // The server reads Heat.eng.srt as English but writes Heat.en.srt, and picks the format from the download.
    expect(subtitleReplacement([sidecar({ path: 'Heat/Heat.eng.srt' })], result)).toBe(`EN subtitles are already there. ${rule}`)
    expect(subtitleReplacement([sidecar({ format: 'ass', path: 'Heat/Heat.en.ass' })], result)).toBe(`EN subtitles are already there. ${rule}`)
  })
  it('still discloses a possible replacement when nothing similar is listed', () => {
    for (const other of [sidecar({ hi: true }), sidecar({ forced: true }), sidecar({ language: 'de' })]) expect(subtitleReplacement([other], result)).toBe(rule)
    expect(subtitleReplacement(undefined, result)).toBe(rule)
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
