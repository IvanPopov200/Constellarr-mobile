import { Platform } from 'react-native'
import { PlayerQueue as Queue, TrackPlayer as Player, type TrackItem } from 'react-native-nitro-player'

import { QueueLostError, type MusicTrack } from '@/player/music-engine'
import { fakeNitro } from '@/player/nitro-fake'
import { musicEngine } from '@/player/nitro-music'

jest.mock('react-native-nitro-player', () => jest.requireActual('react-native-nitro-player/mock'))

const queue = jest.mocked(Queue)
const player = jest.mocked(Player)
// Registered once when the adapter loads, so they are read before any test clears the mocks.
const changeTrack = player.onChangeTrack.mock.calls[0][0]
const changeState = player.onPlaybackStateChange.mock.calls[0][0]
const progress = player.onPlaybackProgressChange.mock.calls[0][0]
const press = player.onNotificationButtonPress.mock.calls[0][0]
const buttons = player.configure.mock.calls[0][0]

const song = (id: string): MusicTrack => ({ id, title: `Song ${id}`, artist: 'Artist', album: 'Album', duration: 20, source: `https://jf.example/Audio/${id}?ApiKey=secret` })
const native = (id: string) => ({ id }) as TrackItem
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 50 && !ready(); i++) await new Promise<void>((resolve) => setImmediate(() => resolve()))
}
const events = { onTrack: jest.fn(), onState: jest.fn(), onProgress: jest.fn(), onError: jest.fn(), onFavourite: jest.fn(), onSilenced: jest.fn() }
let unsubscribe = () => {}
let fake = fakeNitro()
const loadedList = () => fake.native.loaded

beforeEach(async () => {
  await musicEngine.clear()
  jest.clearAllMocks()
  fake = fakeNitro()
  unsubscribe = musicEngine.subscribe(events)
})

afterEach(() => unsubscribe())

const loaded = async (...ids: string[]) => {
  await musicEngine.load(ids.map(song))
  changeTrack(native(ids[0]))
  jest.clearAllMocks()
}

describe('load', () => {
  it('starts the new queue paused at the position, then drops the old one', async () => {
    await loaded('a')
    const old = loadedList()
    await musicEngine.load([song('b'), song('c')], { index: 1, position: 12, paused: true })
    expect(queue.addTracksToPlaylist).toHaveBeenCalledWith(loadedList(), [expect.objectContaining({ id: 'b', url: song('b').source, artwork: null }), expect.objectContaining({ id: 'c' })])
    expect(fake.on()).toBe('c')
    expect(player.seek).toHaveBeenCalledWith(12)
    expect(fake.native.playing).toBe(false)
    expect([...fake.native.playlists.keys()]).toEqual([loadedList()])
    expect(old).not.toBe(loadedList())
  })

  it('loads even when tidying up the old playlists fails, and tries again at the next load', async () => {
    await loaded('a')
    queue.deletePlaylist.mockRejectedValueOnce(new Error('Playlist not found'))
    await musicEngine.load([song('b')])
    expect(fake.order()).toEqual(['b'])
    await musicEngine.load([song('c')])
    expect([...fake.native.playlists.keys()]).toEqual([loadedList()])
  })

  it('reports the pause a load ends in, even when the queue before it was paused too', async () => {
    await loaded('a')
    changeState('playing')
    changeState('paused')
    const loading = musicEngine.load([song('b')])
    await musicEngine.pause()
    await loading
    expect(events.onState).toHaveBeenLastCalledWith('paused')
    expect(events.onState).toHaveBeenCalledTimes(3)
    expect(fake.native.playing).toBe(false)
  })

  it('tells the library the format, and starts a new queue with every heart off', async () => {
    await musicEngine.load([{ ...song('a'), format: 'FLAC' }, song('b')])
    const [[, [first, second]]] = queue.addTracksToPlaylist.mock.calls
    expect(first.extraPayload).toEqual({ format: 'flac' })
    expect(second.extraPayload).toBeUndefined()
    expect(player.setNotificationButtonState.mock.calls).toEqual([
      [{ buttonId: 'favourite', isActive: false }],
      [{ buttonId: 'favourite', trackIds: ['a', 'b'], isActive: false }],
    ])
  })

  it('reports the first track of a new queue even when an id repeats', async () => {
    await loaded('a')
    await musicEngine.load([song('a')])
    changeTrack(native('a'))
    expect(events.onTrack).toHaveBeenCalledWith('a')
  })
})

describe('order', () => {
  it('drops a load that a clear overtook, and the playlist it made', async () => {
    let release: (id: string) => void = () => {}
    queue.createPlaylist.mockImplementationOnce(() => new Promise<string>((resolve) => (release = resolve)))
    const loading = musicEngine.load([song('a')])
    await until(() => queue.createPlaylist.mock.calls.length > 0)
    const clearing = musicEngine.clear()
    release('late')
    await Promise.all([loading, clearing])
    expect(player.play).not.toHaveBeenCalled()
    expect(queue.deletePlaylist).toHaveBeenCalledWith('late')
    expect(queue.loadPlaylist).not.toHaveBeenCalledWith('late', 0)
  })

  it('does not bring back a failed song removed while its new address was on the way', async () => {
    await loaded('a', 'b')
    changeTrack(native('a'), 'error')
    let release = () => {}
    player.updateTracks.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    const renewing = musicEngine.replaceSources({ a: 'https://jf.example/fresh' })
    const removing = musicEngine.remove(['a'])
    await until(() => player.updateTracks.mock.calls.length > 0)
    release()
    await Promise.all([renewing, removing])
    const fresh = queue.addTracksToPlaylist.mock.calls[0]?.[1][0].id
    expect(queue.removeTracksFromPlaylist).toHaveBeenLastCalledWith(loadedList(), [fresh])
    await musicEngine.skipTo('b')
    expect(player.skipToIndex).toHaveBeenLastCalledWith(0)
  })
})

describe('overtaking', () => {
  it('does not empty a queue loaded while a clear was still finishing', async () => {
    await loaded('a')
    let release: (id: string) => void = () => {}
    queue.createPlaylist.mockImplementationOnce(() => new Promise<string>((resolve) => (release = resolve)))
    const clearing = musicEngine.clear()
    await until(() => queue.createPlaylist.mock.calls.length > 0)
    const loading = musicEngine.load([song('b')])
    release('empty')
    fake.native.playlists.set('empty', [])
    await Promise.all([clearing, loading])
    expect(events.onTrack).not.toHaveBeenCalledWith(null)
    expect(fake.order()).toEqual(['b'])
  })

  it('leaves no playlist behind whichever call wins', async () => {
    await loaded('a')
    let release = () => {}
    queue.addTracksToPlaylist.mockImplementationOnce(async (id, tracks) => {
      await new Promise<void>((resolve) => (release = resolve))
      fake.native.playlists.get(id)!.push(...tracks)
    })
    const second = musicEngine.load([song('b')])
    await until(() => queue.addTracksToPlaylist.mock.calls.length > 0)
    const clearing = musicEngine.clear()
    const third = musicEngine.load([song('c')])
    release()
    await Promise.all([second, clearing, third])
    expect([...fake.native.playlists.keys()]).toEqual([loadedList()])
    expect(fake.order()).toEqual(['c'])
  })

  it('pauses at once, and a load still on its way does not start playing', async () => {
    let release: (id: string) => void = () => {}
    queue.createPlaylist.mockImplementationOnce(() => new Promise<string>((resolve) => (release = resolve)))
    const loading = musicEngine.load([song('a')])
    await until(() => queue.createPlaylist.mock.calls.length > 0)
    await musicEngine.pause()
    expect(player.pause).toHaveBeenCalledTimes(2)
    fake.native.playlists.set('held', [])
    release('held')
    await loading
    expect(player.play).not.toHaveBeenCalled()
  })

  it('lets a pause from outside take back a play still waiting behind another call', async () => {
    await loaded('a', 'b', 'c')
    changeState('playing')
    let release = () => {}
    queue.reorderTrackInPlaylist.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    const moving = musicEngine.arrange(['c', 'a', 'b'])
    const playing = musicEngine.play()
    await until(() => queue.reorderTrackInPlaylist.mock.calls.length > 0)
    changeState('paused', 'user_action')
    release()
    await Promise.all([moving, playing])
    expect(player.play).not.toHaveBeenCalled()
    await musicEngine.play()
    expect(player.play).toHaveBeenCalledTimes(1)
  })

  it('leaves a queue alone when the one it replaced failed to load', async () => {
    let refuse = () => {}
    queue.loadPlaylist.mockImplementationOnce(() => new Promise<void>((_, reject) => (refuse = () => reject(new Error('refused')))))
    const first = musicEngine.load([song('a')]).catch((error: unknown) => error)
    await until(() => queue.loadPlaylist.mock.calls.length > 0)
    const second = musicEngine.load([song('b')])
    refuse()
    await second
    expect(await first).not.toBeInstanceOf(QueueLostError)
    expect(events.onState).not.toHaveBeenCalledWith('idle')
    expect(fake.order()).toEqual(['b'])
    expect(fake.native.playing).toBe(true)
  })

  it('stops a long arrangement for a clear', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `s${i}`)
    await loaded(...ids)
    let release = () => {}
    queue.reorderTrackInPlaylist.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    const arranging = musicEngine.arrange([...ids].reverse())
    await until(() => queue.reorderTrackInPlaylist.mock.calls.length > 0)
    const clearing = musicEngine.clear()
    release()
    await Promise.all([arranging, clearing])
    expect(queue.reorderTrackInPlaylist).toHaveBeenCalledTimes(1)
  })

  it('gives a native call that never answers ten seconds, then empties the queue, refuses calls made for it, and ignores the late answer', async () => {
    jest.useFakeTimers()
    await loaded('a', 'b')
    let answer = () => {}
    player.skipToNext.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)))
    const stuck = expect(musicEngine.next()).rejects.toBeInstanceOf(QueueLostError)
    const after = expect(musicEngine.skipTo('b')).rejects.toBeInstanceOf(QueueLostError)
    await jest.advanceTimersByTimeAsync(10_000)
    await stuck
    await after
    expect(events.onTrack).toHaveBeenCalledWith(null)
    expect(fake.order()).toEqual([])
    answer()
    changeTrack(native('b'))
    expect(events.onTrack).not.toHaveBeenCalledWith('b')
    await musicEngine.load([song('c')])
    expect(fake.order()).toEqual(['c'])
    jest.useRealTimers()
  })
})

describe('late answers', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it.each<[string, () => () => void, () => Promise<unknown>]>([
    [
      'a clear',
      () => {
        let answer = () => {}
        const real = queue.createPlaylist.getMockImplementation()!
        queue.createPlaylist.mockImplementationOnce((...args) => new Promise((resolve) => (answer = () => resolve(real(...args)))))
        return () => answer()
      },
      () => musicEngine.clear(),
    ],
    [
      'a load',
      () => {
        let answer = () => {}
        player.play.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)))
        return () => answer()
      },
      () => musicEngine.load([song('b')]),
    ],
    [
      'the pause after a refused load',
      () => {
        let answer = () => {}
        queue.loadPlaylist.mockImplementationOnce(() => {
          player.pause.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)))
          return Promise.reject(new Error('refused'))
        })
        return () => answer()
      },
      () => musicEngine.load([song('b')]),
    ],
  ])('leaves the queue loaded since alone when %s answers after its deadline', async (_name, hold, work) => {
    await loaded('a')
    const answer = hold()
    const stuck = work().catch(() => undefined)
    await jest.advanceTimersByTimeAsync(10_000)
    await stuck
    await musicEngine.load([song('c')])
    answer()
    await jest.advanceTimersByTimeAsync(100)
    expect(fake.order()).toEqual(['c'])
    expect(fake.native.playlists.has(loadedList()!)).toBe(true)
  })
})

describe('events', () => {
  it('reports a track change once, and ignores tracks of other queues', async () => {
    await loaded('a', 'b')
    changeTrack(native('b'))
    changeTrack(native('b'))
    changeTrack(native('gone'))
    expect(events.onTrack.mock.calls).toEqual([['b']])
  })

  it('tells the end of the queue apart from a pause on both platforms', async () => {
    await loaded('a')
    changeState('playing')
    changeState('paused', 'user_action')
    changeState('paused', 'end')
    changeState('playing')
    changeState('stopped', 'end')
    changeState('playing')
    changeState('buffering', 'end')
    changeState('paused')
    expect(events.onState.mock.calls.flat()).toEqual(['playing', 'paused', 'ended', 'playing', 'ended', 'playing', 'ended'])
  })

  it('stays ended through the states iOS reports after the end', async () => {
    await loaded('a', 'b')
    changeState('playing')
    changeState('paused', 'end')
    changeState('paused')
    changeState('buffering')
    changeState('paused')
    expect(events.onState).toHaveBeenLastCalledWith('ended')
    changeTrack(native('a'))
    changeState('buffering')
    expect(events.onState).toHaveBeenLastCalledWith('buffering')
  })

  it('keeps its state while nobody listens', async () => {
    await loaded('a')
    unsubscribe()
    changeState('playing')
    unsubscribe = musicEngine.subscribe(events)
    changeState('playing')
    expect(events.onState).not.toHaveBeenCalled()
  })

  it('falls back to the known duration while the library has none', async () => {
    await loaded('a')
    progress(3, 0)
    progress(4, 19.5, true)
    expect(events.onProgress.mock.calls).toEqual([[3, 20, false], [4, 19.5, true]])
  })

  it('reports a failure the iOS patch names once per song, without moving or an address', async () => {
    await loaded('a', 'b')
    changeTrack(native('b'), 'error')
    changeTrack(native('b'), 'error')
    changeState('stopped', 'error')
    expect(events.onError.mock.calls).toEqual([['b', 'This song could not be played.']])
    expect(events.onTrack).not.toHaveBeenCalled()
    await musicEngine.replaceSources({ b: 'https://jf.example/new' })
    changeTrack(native('b'), 'error')
    expect(events.onError).toHaveBeenCalledTimes(2)
  })

  it('takes an Android error state for the song it is on, and stops after three in a row', async () => {
    Platform.OS = 'android'
    await loaded('a', 'b', 'c', 'd')
    changeState('stopped', 'error')
    expect(events.onError).toHaveBeenLastCalledWith('a', 'This song could not be played.')
    expect(events.onState).toHaveBeenLastCalledWith('paused')
    changeTrack(native('b'))
    changeState('stopped', 'error')
    changeTrack(native('c'))
    expect(player.pause).not.toHaveBeenCalled()
    changeState('stopped', 'error')
    expect(player.pause).toHaveBeenCalled()
    Platform.OS = 'ios'
  })

  it('tells a pause from outside the app apart from every other, also while nothing plays', async () => {
    await loaded('a', 'b', 'c', 'd')
    changeState('playing')
    await musicEngine.pause()
    changeState('paused')
    changeState('playing')
    for (const id of ['a', 'b', 'c']) {
      changeTrack(native(id))
      changeTrack(native(id), 'error')
    }
    changeState('paused')
    expect(events.onSilenced).not.toHaveBeenCalled()
    changeState('paused', 'user_action')
    changeState('playing')
    changeState('paused', 'user_action')
    changeState('stopped', 'user_action')
    expect(events.onSilenced).toHaveBeenCalledTimes(3)
    expect(events.onState.mock.calls.flat()).toEqual(['playing', 'paused', 'playing', 'paused', 'playing', 'paused'])
  })

  it('counts failures in a row only until music plays', async () => {
    await loaded('a', 'b', 'c')
    changeTrack(native('a'), 'error')
    changeTrack(native('b'))
    progress(1, 20)
    changeTrack(native('b'), 'error')
    changeTrack(native('c'))
    changeTrack(native('c'), 'error')
    expect(player.pause).not.toHaveBeenCalled()
  })
})

describe('stalls', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('fails a song whose clock stands still while it should play, and moves on', async () => {
    await loaded('a', 'b')
    changeState('buffering')
    jest.advanceTimersByTime(19_000)
    expect(events.onError).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1_000)
    expect(events.onError).toHaveBeenCalledWith('a', 'This song could not be played.')
    expect(player.skipToNext).toHaveBeenCalled()
  })

  it('waits as long as the clock moves, and never while paused', async () => {
    await loaded('a', 'b')
    changeState('playing')
    for (let second = 1; second <= 30; second++) {
      jest.advanceTimersByTime(1_000)
      progress(second, 20)
    }
    changeState('paused')
    jest.advanceTimersByTime(60_000)
    expect(events.onError).not.toHaveBeenCalled()
  })

  it('stops at the last song instead of moving on', async () => {
    await loaded('a')
    changeState('playing')
    jest.advanceTimersByTime(20_000)
    expect(player.pause).toHaveBeenCalled()
    expect(player.skipToNext).not.toHaveBeenCalled()
  })
})

describe('queue edits', () => {
  it('moves only the tracks that are out of place', async () => {
    await loaded('a', 'b', 'c', 'd')
    await musicEngine.arrange(['a', 'c', 'd', 'b'])
    expect(queue.reorderTrackInPlaylist.mock.calls).toEqual([[loadedList(), 'b', 3]])
  })

  it('moves a song dragged from the start of 900 to the end with one call', async () => {
    const ids = Array.from({ length: 900 }, (_, i) => `s${i}`)
    await loaded(...ids)
    await musicEngine.arrange([...ids.slice(1), ids[0]])
    expect(queue.reorderTrackInPlaylist.mock.calls).toEqual([[loadedList(), 's0', 899]])
  })

  it('applies only the newest of two orders that overlap, leaving native and adapter alike', async () => {
    await loaded('a', 'b', 'c', 'd')
    let release = () => {}
    queue.reorderTrackInPlaylist.mockImplementationOnce(async (id, trackId, to) => {
      await new Promise<void>((resolve) => (release = resolve))
      const tracks = fake.native.playlists.get(id)!
      tracks.splice(to, 0, ...tracks.splice(tracks.findIndex((t) => t.id === trackId), 1))
    })
    const first = musicEngine.arrange(['a', 'd', 'c', 'b'])
    await until(() => queue.reorderTrackInPlaylist.mock.calls.length > 0)
    const second = musicEngine.arrange(['a', 'b', 'c', 'd'])
    release()
    await Promise.all([first, second])
    expect(fake.order()).toEqual(['a', 'b', 'c', 'd'])
    await musicEngine.skipTo('b')
    expect(fake.on()).toBe('b')
  })

  it('keeps its order when the library refuses the first move, and gives the queue up when it refuses a later one', async () => {
    await loaded('a', 'b', 'c', 'd')
    queue.reorderTrackInPlaylist.mockRejectedValueOnce(new Error('refused'))
    await expect(musicEngine.arrange(['a', 'c', 'b', 'd'])).rejects.toThrow('refused')
    await musicEngine.skipTo('b')
    expect(fake.on()).toBe('b')
    expect(fake.order()).toEqual(['a', 'b', 'c', 'd'])
    const move = queue.reorderTrackInPlaylist.getMockImplementation()!
    queue.reorderTrackInPlaylist.mockImplementationOnce(move).mockRejectedValueOnce(new Error('refused'))
    await expect(musicEngine.arrange(['d', 'c', 'b', 'a'])).rejects.toBeInstanceOf(QueueLostError)
    expect(fake.order()).toEqual([])
    expect(events.onState).toHaveBeenLastCalledWith('idle')
  })

  it('refuses an order a newer one stopped when that one is refused, and keeps the queue as it was', async () => {
    await loaded('a', 'b', 'c')
    queue.reorderTrackInPlaylist.mockRejectedValueOnce(new Error('refused'))
    const results = await Promise.allSettled([musicEngine.arrange(['b', 'a', 'c']), musicEngine.arrange(['b', 'c', 'a']), musicEngine.arrange(['c', 'b', 'a'])])
    expect(results.map((result) => result.status === 'rejected' && result.reason.message)).toEqual(['refused', 'refused', 'refused'])
    expect(fake.order()).toEqual(['a', 'b', 'c'])
    await musicEngine.skipTo('b')
    expect(fake.on()).toBe('b')
  })

  it('removes by the library id and empties through clear', async () => {
    await loaded('a', 'b')
    await musicEngine.remove(['b'])
    expect(queue.removeTracksFromPlaylist).toHaveBeenCalledWith(loadedList(), ['b'])
    changeState('playing')
    await musicEngine.remove(['a'])
    expect(events.onState).toHaveBeenLastCalledWith('idle')
    expect(events.onTrack).toHaveBeenLastCalledWith(null)
  })

  it('inserts at the index', async () => {
    await loaded('a', 'b')
    await musicEngine.insert([song('a2')], 1)
    expect(queue.addTracksToPlaylist).toHaveBeenCalledWith(loadedList(), [expect.objectContaining({ id: 'a2' })], 1)
  })

  it('still tells about a removed song the library plays before it confirms the removal', async () => {
    await loaded('a', 'b', 'c')
    let confirm = () => {}
    const real = queue.removeTracksFromPlaylist.getMockImplementation()!
    queue.removeTracksFromPlaylist.mockImplementationOnce((...args) => new Promise((resolve) => (confirm = () => resolve(real(...args)))))
    const removing = musicEngine.remove(['b'])
    await until(() => queue.removeTracksFromPlaylist.mock.calls.length > 0)
    changeTrack(native('b'))
    confirm()
    await removing
    changeTrack(native('b'))
    changeTrack(native('c'))
    expect(events.onTrack.mock.calls).toEqual([['b'], ['c']])
  })

  it('refuses to add to or move in an empty engine, which only a load fills', async () => {
    await expect(musicEngine.insert([song('a')], 0)).rejects.toBeInstanceOf(QueueLostError)
    for (const call of [musicEngine.play, musicEngine.next, musicEngine.previous, () => musicEngine.seek(3), () => musicEngine.skipTo('a')])
      await expect(call()).rejects.toBeInstanceOf(QueueLostError)
    expect(queue.createPlaylist).not.toHaveBeenCalled()
    expect(player.play).not.toHaveBeenCalled()
  })
})

describe('replaceSources', () => {
  it('updates the queued tracks whose address changed', async () => {
    await loaded('a', 'b')
    await musicEngine.replaceSources({ a: song('a').source, b: 'https://jf.example/new' })
    expect(player.updateTracks).toHaveBeenCalledWith([expect.objectContaining({ id: 'b', url: 'https://jf.example/new' })])
  })

  it('gives the song playing its new address only once it is over', async () => {
    await loaded('a', 'b')
    await musicEngine.replaceSources({ a: 'https://jf.example/a-new', b: 'https://jf.example/b-new' })
    expect(player.updateTracks).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'b', url: 'https://jf.example/b-new' })])
    changeTrack(native('b'))
    await until(() => player.updateTracks.mock.calls.length > 1)
    expect(player.updateTracks).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'a', url: 'https://jf.example/a-new' })])
  })

  it('keeps the old address of a song whose new one the library refused, quietly, and offers it again', async () => {
    await loaded('a', 'b')
    await musicEngine.replaceSources({ a: 'https://jf.example/a-new' })
    player.updateTracks.mockRejectedValueOnce(new Error('refused'))
    changeTrack(native('b'))
    await until(() => player.updateTracks.mock.calls.length > 1)
    await musicEngine.replaceSources({ a: 'https://jf.example/a-new' })
    expect(player.updateTracks).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'a', url: 'https://jf.example/a-new' })])
  })

  it('brings back a failed track playback stayed on under a fresh id, right after itself', async () => {
    await loaded('a', 'b')
    changeTrack(native('a'), 'error')
    await musicEngine.replaceSources({ a: 'https://jf.example/fresh' })
    expect(player.updateTracks).toHaveBeenCalledWith([])
    const [, [fresh], at] = queue.addTracksToPlaylist.mock.calls[0]
    expect(fresh).toEqual(expect.objectContaining({ url: 'https://jf.example/fresh' }))
    expect(fresh.id).not.toBe('a')
    expect(at).toBe(1)
    expect(queue.removeTracksFromPlaylist).toHaveBeenCalledWith(loadedList(), ['a'])
    // The fresh id still reads as the same place in the queue.
    changeTrack(native(fresh.id))
    expect(events.onTrack).not.toHaveBeenCalled()
  })
})

describe('commands', () => {
  it('translates repeat modes', async () => {
    await musicEngine.setRepeat('all')
    await musicEngine.setRepeat('one')
    await musicEngine.setRepeat('off')
    expect(player.setRepeatMode.mock.calls.flat()).toEqual(['Playlist', 'track', 'off'])
  })

  it('skips to a queue id by its index', async () => {
    await loaded('a', 'b', 'c')
    await musicEngine.skipTo('c')
    expect(player.skipToIndex).toHaveBeenCalledWith(2)
  })

  it('keeps addresses out of rejected commands', async () => {
    await loaded('a')
    player.play.mockRejectedValueOnce(new Error('Could not open https://jf.example/Audio/a?ApiKey=secret'))
    await expect(musicEngine.play()).rejects.toThrow('Could not open the stream')
  })
})

describe('favourites', () => {
  it('offers a heart on Android and the like command on iOS', () => {
    expect(buttons.notificationButtons).toEqual({
      android: [{ id: 'favourite', title: 'Favourite', icon: 'heart', activeIcon: 'heart_filled' }],
      ios: { lockScreen: [{ id: 'favourite', title: 'Favourite', command: 'like' }] },
    })
  })

  it('shows each track’s favourite, again under a failed track’s fresh id, and reports presses by queue id', async () => {
    await loaded('a', 'b')
    await musicEngine.setFavourites({ a: true, gone: true })
    expect(player.setNotificationButtonState.mock.calls).toEqual([[{ buttonId: 'favourite', trackIds: ['a'], isActive: true }]])
    changeTrack(native('a'), 'error')
    await musicEngine.replaceSources({ a: 'https://jf.example/fresh' })
    const fresh = queue.addTracksToPlaylist.mock.calls[0][1][0].id
    expect(player.setNotificationButtonState).toHaveBeenLastCalledWith({ buttonId: 'favourite', trackIds: [fresh], isActive: true })
    press('favourite', native(fresh), { isActive: false })
    press('favourite', native('b'), {})
    press('other', native('b'), { isActive: true })
    expect(events.onFavourite.mock.calls).toEqual([
      ['a', false],
      ['b', true],
    ])
  })
})

describe('volume', () => {
  afterEach(() => jest.useRealTimers())
  const volume = () => player.setVolume.mock.calls.at(-1)?.[0]

  it('sets the volume of the first track before it plays, then of each track as it starts, only when it changes', async () => {
    await musicEngine.load([{ ...song('a'), volume: 0.5 }, { ...song('b'), volume: 0.5 }, song('c')])
    expect(volume()).toBe(50)
    expect(player.setVolume.mock.invocationCallOrder[0]).toBeLessThan(player.play.mock.invocationCallOrder[0])
    changeTrack(native('a'))
    player.setVolume.mockClear()
    changeTrack(native('b'))
    expect(player.setVolume).not.toHaveBeenCalled()
    changeTrack(native('c'))
    expect(volume()).toBe(100)
  })

  it('fades the playing track to a volume that arrives late, and gives the others theirs as they start', async () => {
    jest.useFakeTimers()
    await loaded('a', 'b')
    await musicEngine.setVolumes({ a: 0.3, b: 0.6 })
    jest.advanceTimersByTime(750)
    // Halfway in decibels: 1 to 0.3 passes 0.55.
    expect(volume()).toBeCloseTo(54.8, 0)
    jest.advanceTimersByTime(800)
    expect(volume()).toBeCloseTo(30)
    const steps = player.setVolume.mock.calls.length
    jest.advanceTimersByTime(1000)
    expect(player.setVolume).toHaveBeenCalledTimes(steps)
    changeTrack(native('b'))
    expect(volume()).toBeCloseTo(60)
    // A fade ends exactly on its level, so the next track at that level makes no call.
    await musicEngine.setVolumes({ b: 0.3 })
    jest.advanceTimersByTime(2000)
    await musicEngine.insert([{ ...song('c'), volume: 0.3 }], 2)
    player.setVolume.mockClear()
    changeTrack(native('c'))
    expect(player.setVolume).not.toHaveBeenCalled()
  })
})
