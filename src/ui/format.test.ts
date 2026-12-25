import { formatBytes, formatClock, formatDate, formatDuration, formatRelative, formatSpeed, parseInstant, unknown } from '@/ui/format'

const bad = [undefined, null, Number.NaN, -1, Number.POSITIVE_INFINITY]

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [512, '512 B'],
    [1536, '1.5 KB'],
    [25 * 1024 ** 2, '25 MB'],
    [4.2 * 1024 ** 3, '4.2 GB'],
    [3 * 1024 ** 6, `${(3072).toLocaleString()} PB`],
  ])('%p bytes reads %p', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text)
  })

  it.each(bad)('shows %p as unknown', (value) => {
    expect(formatBytes(value)).toBe(unknown)
    expect(formatSpeed(value)).toBe(unknown)
  })

  it('adds a unit of time to speeds', () => {
    expect(formatSpeed(2.5 * 1024 ** 2)).toBe('2.5 MB/s')
  })
})

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [0.4, '0s'],
    [59, '59s'],
    [95, '1m 35s'],
    [3_600, '1h'],
    [7_260, '2h 1m'],
    [200_000, '2d 7h'],
    [86_400 * 400, '400d'],
  ])('%p seconds reads %p', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text)
  })

  it.each(bad)('shows %p as unknown', (value) => {
    expect(formatDuration(value)).toBe(unknown)
  })
})

describe('instants', () => {
  const now = new Date('2026-12-07T12:00:00Z')

  it('reads a date-only value as that day where the user is', () => {
    const day = parseInstant('2026-12-08')
    expect([day?.getFullYear(), day?.getMonth(), day?.getDate()]).toEqual([2026, 11, 8])
  })

  it.each(['', 'soon', '0001-01-01T00:00:00Z', '0001-01-01', '2026-02-31', '2026-02-31T10:00:00Z', '2026-13-01', null, undefined])('treats %p as unknown', (value) => {
    expect(parseInstant(value)).toBeNull()
    expect(formatDate(value, now)).toBe(unknown)
    expect(formatRelative(value, now)).toBe(unknown)
  })

  it('accepts a leap day, and a year or month alone as its first day', () => {
    expect(parseInstant('2028-02-29')?.getDate()).toBe(29)
    const month = parseInstant('2027-05')
    expect([month?.getFullYear(), month?.getMonth(), month?.getDate()]).toEqual([2027, 4, 1])
    expect(parseInstant('2027')?.getMonth()).toBe(0)
  })

  it('names the year only outside the current one', () => {
    expect(formatDate('2026-03-01', now)).not.toMatch(/2026/)
    expect(formatDate('2025-03-01', now)).toMatch(/2025/)
  })

  it.each([
    ['2026-12-07T11:59:40Z', 'just now'],
    ['2026-12-07T11:55:00Z', '5m ago'],
    ['2026-12-07T15:00:00Z', 'in 3h'],
    ['2026-12-05T12:00:00Z', '2d ago'],
  ])('describes %p relative to now as %p', (iso, text) => {
    expect(formatRelative(iso, now)).toBe(text)
  })

  it('falls back to the date past a month', () => {
    expect(formatRelative('2026-06-01T00:00:00Z', now)).toBe(formatDate('2026-06-01T00:00:00Z', now))
  })
})

describe('formatClock', () => {
  it.each([
    [0, '0:00'],
    [5.9, '0:05'],
    [245, '4:05'],
    [3599, '59:59'],
    [3723, '1:02:03'],
    [-4, '0:00'],
    [Number.NaN, '0:00'],
    [Number.POSITIVE_INFINITY, '0:00'],
  ])('shows %p seconds as %p', (seconds, text) => {
    expect(formatClock(seconds)).toBe(text)
  })
})
