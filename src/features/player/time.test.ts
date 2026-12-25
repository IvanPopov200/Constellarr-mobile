import { resumePoint } from '@/features/player/time'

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
