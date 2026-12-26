import type { JellyfinItem } from '@/api/home'
import type { Movie } from '@/api/movies'
import type { Album } from '@/api/music'
import type { Series } from '@/api/tv'
import { arrivals, interleave, resumables } from '@/features/home/home-model'

// The status vocabulary lives beside its animated dot, which needs native Reanimated.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const item = (id: string): JellyfinItem => ({ id, mediaType: 'movie', title: id, image: '', url: '' })
const album = (id: string) => ({ id, title: `Album ${id}`, artistName: 'Band', musicBrainzId: '', coverPath: '' }) as Album

describe('what Home offers to go on with', () => {
  it('takes turns between films and albums until one runs out', () => {
    expect(interleave([1, 2, 3], [10])).toEqual([1, 10, 2, 3])
    expect(interleave([], [10, 11])).toEqual([10, 11])
  })

  it('puts what was paused before what comes next, once each, with albums in between', () => {
    const rows = resumables({ continueWatching: [item('a'), item('b')], nextUp: [item('b'), item('c')] }, [album('x')])
    expect(rows.map((row) => [row.key, row.item ? row.paused : 'album'])).toEqual([
      ['watch:a', true],
      ['album:x', 'album'],
      ['watch:b', true],
      ['watch:c', false],
    ])
    expect(resumables({}, [])).toEqual([])
  })
})

const file = (importedAt: string) => ({ rootId: 'r', path: '/f.mkv', size: 1, quality: '1080p', score: 1, importedAt })
const movie = (id: string, addedAt: string, files: ReturnType<typeof file>[]) => ({ id, addedAt, files, metadata: { title: id, year: 1995, poster: '/p.jpg', imdbId: 'tt1' } }) as unknown as Movie
const show = (id: string, addedAt: string, downloaded: number) => ({ id, addedAt, downloaded, metadata: { title: id, year: 0, poster: '', imdbId: 'tt2' } }) as unknown as Series

it('lists only what can be played, newest first, a movie from the day its file came', () => {
  const rows = arrivals(
    [movie('waited', '2026-01-01T00:00:00Z', [file('2026-12-05T00:00:00Z')]), movie('missing', '2026-12-09T00:00:00Z', [])],
    [show('series', '2026-12-03T00:00:00Z', 2), show('nothing yet', '2026-12-08T00:00:00Z', 0)],
    [{ album: album('x'), at: Date.parse('2026-12-04T00:00:00Z') }],
    () => '/cover.jpg',
  )
  expect(rows).toEqual([
    { key: 'movie:waited', title: 'waited', note: '1995', poster: '/p.jpg', kind: 'movie', href: { pathname: '/movies/[id]', params: { id: 'waited' } }, imdbId: 'tt1' },
    { key: 'album:x', title: 'Album x', note: 'Band', poster: '/cover.jpg', kind: 'music', href: { pathname: '/music/albums/[id]', params: { id: 'x' } } },
    { key: 'tv:series', title: 'series', note: 'Series', poster: '', kind: 'tv', href: { pathname: '/tv/[id]', params: { id: 'series' } }, imdbId: 'tt2' },
  ])
})
