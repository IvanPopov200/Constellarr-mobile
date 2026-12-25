// Dragging in the queue, as worklets: every row is the same height, so a finger's place in the list names a row.

// The row under a point measured from the top of the list's content.
export function rowAt(contentY: number, rowHeight: number, count: number) {
  'worklet'
  return Math.min(Math.max(Math.floor(contentY / rowHeight), 0), count - 1)
}

// How many rows the row at index moves while the one at from is held over to: the rows between them make room.
export function rowShift(index: number, from: number, to: number) {
  'worklet'
  if (from < 0 || index === from) return 0
  if (from < to && index > from && index <= to) return -1
  if (to < from && index >= to && index < from) return 1
  return 0
}

// Points to scroll this frame while a finger holds a row near an edge of the visible list: faster the closer it gets.
export function edgeScroll(fingerY: number, visible: number, edge = 64, fastest = 14) {
  'worklet'
  if (fingerY < edge) return -fastest * Math.min(1, (edge - fingerY) / edge)
  if (fingerY > visible - edge) return fastest * Math.min(1, (fingerY - (visible - edge)) / edge)
  return 0
}
