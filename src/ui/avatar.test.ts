import { initials } from '@/ui/avatar'

it.each([
  ['The Beatles', 'TB'],
  ['björk', 'B'],
  ['Florence + the Machine', 'FT'],
  ['2Pac', '2'],
  ['', '?'],
])('reads %p as %p', (name, letters) => {
  expect(initials(name)).toBe(letters)
})
