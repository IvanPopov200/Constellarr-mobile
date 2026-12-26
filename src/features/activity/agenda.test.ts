/**
 * @jest-environment ./src/features/activity/time-zone-environment.js
 */
import type { CalendarEntry } from '@/api/calendar'
import { addDays, coverageNote, dayLabel, entryDay, entryDetail, entryHref, entryStatus, groupByDay, windowDays, shortDay, weekAhead } from '@/features/activity/agenda'
import { formatTime } from '@/ui/format'

// Statuses come from a module that also draws the pulsing dot, which needs the native animation runtime.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

declare const setTimeZone: (zone: string) => void

beforeEach(() => setTimeZone('UTC'))

const entry = (fields: Partial<CalendarEntry>): CalendarEntry => ({
  id: fields.id ?? 'x',
  mediaType: 'movie',
  source: 'movies',
  title: 'Title',
  subtitle: '',
  date: '2026-12-08',
  year: 2026,
  poster: '',
  libraryId: 'm1',
  status: '',
  ...fields,
})

describe('addDays', () => {
  it.each(['America/New_York', 'Europe/Berlin', 'America/Santiago', 'Pacific/Kiritimati'])('steps whole local days across clock changes in %s', (tz) => {
    setTimeZone(tz)
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30')
    expect(addDays('2026-09-05', 1)).toBe('2026-09-06')
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('tiles windows without gaps or overlaps through a clock change', () => {
    setTimeZone('America/New_York')
    let from = '2026-02-20'
    for (let window = 0; window < 4; window++) {
      const to = addDays(from, windowDays - 1)
      const next = addDays(from, windowDays)
      expect(addDays(to, 1)).toBe(next)
      from = next
    }
    expect(from).toBe('2026-06-12')
    expect(addDays('2026-12-07', -windowDays)).toBe('2026-11-09')
  })
})

describe('entryDay', () => {
  it.each(['Pacific/Kiritimati', 'America/Los_Angeles', 'UTC'])('keeps a date-only release on its own day in %s', (tz) => {
    setTimeZone(tz)
    expect(entryDay(entry({ date: '2026-12-08' }))).toBe('2026-12-08')
  })

  it('files an air instant under the viewer’s local day', () => {
    const late = entry({ date: '2026-12-08', airsAt: '2026-12-08T02:00:00Z' })
    setTimeZone('America/New_York')
    expect(entryDay(late)).toBe('2026-12-07')
    setTimeZone('Europe/Berlin')
    expect(entryDay(late)).toBe('2026-12-08')
  })

  it('reads instants on either side of a spring-forward night', () => {
    setTimeZone('America/New_York')
    expect(entryDay(entry({ airsAt: '2026-03-08T04:30:00Z' }))).toBe('2026-03-07')
    expect(entryDay(entry({ airsAt: '2026-03-08T06:30:00Z' }))).toBe('2026-03-08')
  })

  it('falls back to the date when the instant is unreadable', () => {
    expect(entryDay(entry({ date: '2026-12-09', airsAt: 'soon' }))).toBe('2026-12-09')
  })
})

describe('groupByDay', () => {
  const range = { from: '2026-12-07', to: '2027-01-03' }
  const entries = [
    entry({ id: 'm', date: '2026-12-08' }),
    entry({ id: 'late', mediaType: 'tv', date: '2026-12-09', airsAt: '2026-12-09T20:00:00Z' }),
    entry({ id: 'early', mediaType: 'tv', date: '2026-12-09', airsAt: '2026-12-09T09:00:00Z' }),
    entry({ id: 'a', mediaType: 'music', date: '2026-12-09' }),
  ]
  const ids = (days: ReturnType<typeof groupByDay>) => days.map((group) => [group.day, group.entries.map((item) => item.id)])

  it('groups by local day, orders by time within a day, and gives today a heading', () => {
    setTimeZone('UTC')
    expect(ids(groupByDay(entries, 'all', '2026-12-07', range))).toEqual([
      ['2026-12-07', []],
      ['2026-12-08', ['m']],
      ['2026-12-09', ['a', 'early', 'late']],
    ])
  })

  it('keeps only the chosen kind', () => {
    setTimeZone('UTC')
    expect(ids(groupByDay(entries, 'tv', '2026-12-08', range))).toEqual([
      ['2026-12-08', []],
      ['2026-12-09', ['early', 'late']],
    ])
  })

  it('places today between the days around it', () => {
    expect(groupByDay(entries, 'all', '2026-12-10', { from: '2026-12-01', to: '2026-12-31' }).map((group) => group.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10'])
  })

  it('adds no today heading outside the loaded range or to an empty window', () => {
    expect(groupByDay(entries, 'all', '2027-02-01', range).map((group) => group.day)).toEqual(['2026-12-08', '2026-12-09'])
    expect(groupByDay(entries, 'movie', '2026-12-07', range).map((group) => group.day)).toEqual(['2026-12-07', '2026-12-08'])
    expect(groupByDay([], 'all', '2026-12-07', range)).toEqual([])
    expect(groupByDay(entries, 'music', '2026-12-07', { from: '2026-12-10', to: '2026-12-31' })).toEqual([{ day: '2026-12-09', entries: [entries[3]] }])
  })
})

describe('dayLabel', () => {
  it('names today, tomorrow, and yesterday before the date', () => {
    expect(dayLabel('2026-12-07', '2026-12-07')).toMatch(/^Today · /)
    expect(dayLabel('2027-01-01', '2026-12-31')).toMatch(/^Tomorrow · .*2027/)
    expect(dayLabel('2026-12-06', '2026-12-07')).toMatch(/^Yesterday · /)
    expect(dayLabel('2026-12-20', '2026-12-07')).not.toMatch(/·|2026/)
  })
})

describe('entryStatus', () => {
  it.each([
    ['available', '2026-12-01', 'Downloaded'],
    ['cutoff-unmet', '2026-12-01', 'Upgrade wanted'],
    ['downloading', '2026-12-01', 'Downloading'],
    ['import-failed', '2026-12-01', 'Failed — could not import'],
    ['unmonitored', '2026-12-20', 'Unmonitored'],
    ['wanted', '2026-12-20', 'Coming soon'],
    ['missing', '2026-12-07', 'Missing'],
    ['wanted', '2026-12-01', 'Missing'],
  ])('shows %s on %s as %s', (status, date, label) => {
    expect(entryStatus(entry({ status, date }), '2026-12-07')?.label).toBe(label)
  })

  it('shows nothing for a release without a library state', () => {
    expect(entryStatus(entry({ mediaType: 'music', status: '' }), '2026-12-07')).toBeNull()
  })

  it('judges an episode airing tonight by the local day of its instant', () => {
    setTimeZone('America/New_York')
    expect(entryStatus(entry({ status: 'wanted', date: '2026-12-08', airsAt: '2026-12-08T02:00:00Z' }), '2026-12-07')?.label).toBe('Missing')
  })
})

describe('entryDetail', () => {
  it('names the episode with its code', () => {
    expect(entryDetail(entry({ mediaType: 'tv', subtitle: 'S01E02 Pilot', season: 1, episode: 2 }))).toBe('S01E02 · Pilot')
    expect(entryDetail(entry({ mediaType: 'tv', subtitle: 'S10E01 ', season: 10, episode: 1 }))).toBe('S10E01')
  })

  it('puts a known air time first', () => {
    const airsAt = '2026-12-08T20:00:00Z'
    expect(entryDetail(entry({ mediaType: 'tv', subtitle: 'S01E02 Pilot', season: 1, episode: 2, airsAt }))).toBe(`${formatTime(airsAt)} · S01E02 · Pilot`)
  })

  it('names the artist and release type for music and the release for movies', () => {
    expect(entryDetail(entry({ mediaType: 'music', artist: 'Band', subtitle: 'EP' }))).toBe('Band · EP')
    expect(entryDetail(entry({ release: 'digital' }))).toBe('Digital release')
    expect(entryDetail(entry({ subtitle: 'Not in the library yet' }))).toBe('Movie')
  })
})

describe('entryHref', () => {
  it('opens the library page of the entry', () => {
    expect(entryHref(entry({ libraryId: 'm1' }))).toEqual({ pathname: '/movies/[id]', params: { id: 'm1' } })
    expect(entryHref(entry({ mediaType: 'music', libraryId: 'al1' }))).toEqual({ pathname: '/music/albums/[id]', params: { id: 'al1' } })
    expect(entryHref(entry({ mediaType: 'tv', libraryId: 's1' }))).toEqual({ pathname: '/tv/[id]', params: { id: 's1' } })
    expect(entryHref(entry({ mediaType: 'tv', libraryId: 's1', episodeId: 'e1' }))).toEqual({ pathname: '/tv/[id]/episode/[episodeId]', params: { id: 's1', episodeId: 'e1' } })
    expect(entryHref(entry({ libraryId: '' }))).toBeUndefined()
  })
})

it('trusts the truncation flag at the exact limit and falls back on older servers', () => {
  const entries = Array<CalendarEntry>(1000)
  expect(coverageNote([{ entries, truncated: false }])).toBe('')
  expect(coverageNote([{ entries, truncated: false }, { entries: [], truncated: true }])).toMatch(/not shown/)
  expect(coverageNote([{ entries }])).toMatch(/not shown/)
})

describe('weekAhead', () => {
  it('marks the kinds of each of the next seven days and lists what comes first', () => {
    const { days, next } = weekAhead(
      [
        entry({ id: 'past', date: '2026-12-06' }),
        entry({ id: 'later', date: '2026-12-14' }),
        entry({ id: 'last', date: '2026-12-13', mediaType: 'music' }),
        entry({ id: 'film', date: '2026-12-08' }),
        entry({ id: 'other film', date: '2026-12-08' }),
      ],
      '2026-12-07',
      2,
    )
    expect(days.map(({ day }) => day)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
    expect(days.map(({ kinds }) => kinds)).toEqual([[], ['movie'], [], [], [], [], ['music']])
    expect(next.map((item) => item.entry.id).sort()).toEqual(['film', 'other film'])
  })

  it('names near days by how near they are', () => {
    expect([shortDay('2026-12-07', '2026-12-07'), shortDay('2026-12-08', '2026-12-07'), shortDay('2026-12-10', '2026-12-07')]).toEqual(['Today', 'Tomorrow', 'Thu'])
  })
})
