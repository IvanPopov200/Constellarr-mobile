import { formatTime, resumePoint } from '@/features/player/time'

describe('formatTime', () => {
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
    expect(formatTime(seconds)).toBe(text)
  })
})

describe('resumePoint', () => {
  it.each([
    [0, 3600, 0],
    [29, 3600, 0],
    [600, 3600, 600],
    [3570, 3600, 3570],
    [3580, 3600, 0],
    [600, 0, 600],
  ])('offers %p of %p as %p', (saved, duration, offered) => {
    expect(resumePoint(saved, duration)).toBe(offered)
  })
})
