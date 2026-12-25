import { edgeScroll, rowAt, rowShift } from '@/features/music/reorder'

// The queue a drag from `from` to `to` shows, built only from rowShift, must be the queue move(from, to) makes.
const shown = (count: number, from: number, to: number) => {
  const rows = Array.from({ length: count }, (_, index) => index)
  const places = rows.map((index) => (index === from ? to : index + rowShift(index, from, to)))
  return rows.sort((a, b) => places[a] - places[b])
}
const moved = (count: number, from: number, to: number) => {
  const rows = Array.from({ length: count }, (_, index) => index)
  rows.splice(to, 0, ...rows.splice(from, 1))
  return rows
}

describe('rowShift', () => {
  it('moves nothing while no row is held, and nothing but the held row when it has not moved', () => {
    expect([0, 1, 2].map((index) => rowShift(index, -1, 2))).toEqual([0, 0, 0])
    expect([0, 1, 2].map((index) => rowShift(index, 1, 1))).toEqual([0, 0, 0])
  })

  it.each([
    [0, 4],
    [4, 0],
    [2, 3],
    [3, 2],
    [0, 1],
    [5, 5],
    [6, 0],
    [0, 6],
  ])('shows a drag from %p to %p as the queue that moving there makes', (from, to) => {
    expect(shown(7, from, to)).toEqual(moved(7, from, to))
  })
})

describe('rowAt', () => {
  it.each([
    [0, 0],
    [63.9, 0],
    [64, 1],
    [-30, 0],
    [64 * 900, 899],
    [64 * 2000, 899],
  ])('finds the row at %p points', (y, row) => {
    expect(rowAt(y, 64, 900)).toBe(row)
  })
})

describe('edgeScroll', () => {
  it('scrolls only near an edge, faster closer to it, never past the fastest', () => {
    expect(edgeScroll(300, 600)).toBe(0)
    expect(edgeScroll(64, 600)).toBe(0)
    expect(edgeScroll(32, 600)).toBe(-7)
    expect(edgeScroll(0, 600)).toBe(-14)
    expect(edgeScroll(-50, 600)).toBe(-14)
    expect(edgeScroll(568, 600)).toBe(7)
    expect(edgeScroll(700, 600)).toBe(14)
  })
})
