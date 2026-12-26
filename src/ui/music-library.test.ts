import type { Album, Artist } from '@/api/music'
import { newAlbums, playedAlbums } from '@/ui/music-library'

// The player's index loads the video engine.
jest.mock('@/player', () => ({}))

const album = (id: string, patch: Partial<Album> = {}) => ({ id, title: id, size: 1, addedAt: '', files: [], ...patch }) as Album
const library = (...albums: Album[]) => [{ id: 'a', albums } as Artist]

it('orders albums by when their music came, leaving out those with nothing to play', () => {
  const file = (importedAt: string) => ({ importedAt }) as NonNullable<Album['files']>[number]
  const rows = newAlbums(
    library(
      album('waited', { addedAt: '2026-01-01T00:00:00Z', files: [file('2026-12-05T00:00:00Z'), file('2026-12-04T00:00:00Z')] }),
      album('older', { addedAt: '2026-12-01T00:00:00Z' }),
      album('missing', { size: 0, addedAt: '2026-12-09T00:00:00Z' }),
      album('undated'),
    ),
  )
  expect(rows.map(({ album: { id } }) => id)).toEqual(['waited', 'older', 'undated'])
  expect(newAlbums(undefined)).toEqual([])
})

it('keeps the order albums were played in, without those Constellarr does not hold', () => {
  const played = [
    { itemId: 'j2', playedAt: '2026-12-05T00:00:00Z' },
    { itemId: 'only in Jellyfin', playedAt: '2026-12-04T00:00:00Z' },
    { itemId: 'gone', playedAt: '2026-12-03T00:00:00Z' },
    { itemId: 'j1', playedAt: '2026-12-02T00:00:00Z' },
  ]
  const held = [
    { itemId: 'j1', albumId: 'one', artistId: 'a' },
    { itemId: 'j2', albumId: 'two', artistId: 'a' },
    { itemId: 'gone', albumId: 'removed since', artistId: 'a' },
  ]
  expect(playedAlbums(played, held, library(album('one'), album('two'))).map((row) => [row.album.id, row.playedAt])).toEqual([
    ['two', '2026-12-05T00:00:00Z'],
    ['one', '2026-12-02T00:00:00Z'],
  ])
})
