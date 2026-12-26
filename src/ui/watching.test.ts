import type { JellyfinItem } from '@/api/home'
import { episodeLabel, jellyfinHref, jellyfinTarget, progressOf, timeLeft, watchedPercent } from '@/ui/watching'

const item = (patch: Partial<JellyfinItem>): JellyfinItem => ({ id: 'j1', mediaType: 'movie', title: 'Heat', image: '', url: '', ...patch })

it('plays matched movies and episodes, links matched TV as closely as the server matched it, and leaves the rest to Jellyfin', () => {
  expect(jellyfinTarget(item({ libraryId: 'm1' }))).toEqual({ kind: 'movie', id: 'm1' })
  expect(jellyfinTarget(item({ mediaType: 'tv', libraryId: 's1', episodeId: 'e1' }))).toEqual({ kind: 'episode', seriesId: 's1', episodeId: 'e1' })
  expect(jellyfinTarget(item({ mediaType: 'tv', libraryId: 's1' }))).toBeNull()
  expect(jellyfinTarget(item({}))).toBeNull()
  expect(jellyfinHref(item({ libraryId: 'm1' }))).toEqual({ pathname: '/movies/[id]', params: { id: 'm1' } })
  expect(jellyfinHref(item({ mediaType: 'tv', libraryId: 's1', episodeId: 'e1', season: 2 }))).toEqual({ pathname: '/tv/[id]/episode/[episodeId]', params: { id: 's1', episodeId: 'e1' } })
  expect(jellyfinHref(item({ mediaType: 'tv', libraryId: 's1', season: 2 }))).toEqual({ pathname: '/tv/[id]/season/[season]', params: { id: 's1', season: '2' } })
  expect(jellyfinHref(item({ mediaType: 'tv', libraryId: 's1' }))).toEqual({ pathname: '/tv/[id]', params: { id: 's1' } })
  expect(jellyfinHref(item({}))).toBeNull()
})

it('says which episode, how far and how long is left, and nothing where Jellyfin said nothing', () => {
  expect([episodeLabel(item({ season: 1, episode: 2 })), episodeLabel(item({}))]).toEqual(['S01E02', ''])
  expect([watchedPercent(item({ progress: 42.5 })), watchedPercent(item({ progress: 130 })), watchedPercent(item({}))]).toEqual([42.5, 100, 0])
  expect([timeLeft(item({ minutesLeft: 75 })), timeLeft(item({}))]).toEqual(['1h 15m left', ''])
})

it('finds where the person is in a title: what they paused first, then the next episode of the series', () => {
  const paused = item({ id: 'p', mediaType: 'tv', libraryId: 's1', episodeId: 'e2' })
  const next = item({ id: 'n', mediaType: 'tv', libraryId: 's1', episodeId: 'e3' })
  expect(progressOf({ continueWatching: [paused], nextUp: [next] }, 's1')).toEqual({ item: paused, paused: true })
  expect(progressOf({ continueWatching: [paused], nextUp: [next] }, 's1', 'e3')).toEqual({ item: next, paused: false })
  expect(progressOf({ continueWatching: [paused], nextUp: [next] }, 's1', 'e9')).toEqual({ item: undefined, paused: false })
  expect(progressOf(undefined, 's1')).toEqual({ item: undefined, paused: false })
})
