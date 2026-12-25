import { ApiError } from '@/api/client'
import type { MusicEngine, MusicEvents, MusicTrack } from '@/player/music-engine'
import { createMusicQueue, type Song } from '@/player/music-queue'

// An engine that keeps its queue as ids and lets a test speak for it.
function fakeEngine() {
  let events: MusicEvents = {}
  const state = { ids: [] as string[], sources: {} as Record<string, string> }
  const track = (tracks: MusicTrack[]) => tracks.forEach((t) => (state.sources[t.id] = t.source))
  const engine = {
    load: jest.fn(async (tracks: MusicTrack[], _options?: { index?: number }) => {
      state.ids = tracks.map((t) => t.id)
      track(tracks)
    }),
    insert: jest.fn(async (tracks: MusicTrack[], index: number) => {
      state.ids.splice(index, 0, ...tracks.map((t) => t.id))
      track(tracks)
    }),
    remove: jest.fn(async (ids: string[]) => void (state.ids = state.ids.filter((id) => !ids.includes(id)))),
    arrange: jest.fn(async (ids: string[]) => void (state.ids = ids)),
    replaceSources: jest.fn(async (sources: Record<string, string>) => void Object.assign(state.sources, sources)),
    clear: jest.fn(async () => void (state.ids = [])),
    play: jest.fn(async () => undefined),
    pause: jest.fn(async () => undefined),
    seek: jest.fn(async () => undefined),
    next: jest.fn(async () => undefined),
    previous: jest.fn(async () => undefined),
    skipTo: jest.fn(async () => undefined),
    setRepeat: jest.fn(async () => undefined),
    subscribe: jest.fn((next: MusicEvents) => {
      events = next
      return () => undefined
    }),
  } satisfies MusicEngine
  return { engine, state, emit: () => events }
}

const song = (key: string, format = 'flac'): Song => ({
  key,
  title: `Song ${key}`,
  artist: 'Artist',
  album: 'Album',
  duration: 200,
  cover: null,
  itemId: `jf-${key}`,
  format,
  lossless: format === 'flac' || format === 'wavpack',
  albumId: 'b1',
  artistId: 'a1',
})
const songs = (...keys: string[]) => keys.map((key) => song(key))

let tokens = 0
function setup({ random = (): number => 0.5 } = {}) {
  const fake = fakeEngine()
  const signIn = jest.fn(async () => ({ serverURL: 'http://jf.example', userId: 'u1', accessToken: `token-${++tokens}` }))
  const mayReach = jest.fn(async () => true)
  const queue = createMusicQueue({ engine: fake.engine, mayReach, random })
  queue.connect(signIn)
  queue.start()
  const keys = () => queue.getSnapshot().queue.map((entry) => entry.key)
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { ...fake, queue, signIn, mayReach, keys, flush, music: queue.actions }
}

describe('music queue', () => {
  it('plays songs from an index, with sources, artwork without a token, and what converts', async () => {
    const { queue, music, engine, state } = setup()
    await music.play([song('1'), song('2', 'wavpack'), song('3')], { index: 1 })
    expect(queue.getSnapshot()).toMatchObject({ index: 1, current: { key: '2', converted: true, format: 'wavpack' }, state: 'buffering' })
    expect(queue.getSnapshot().queue[0].converted).toBe(false)
    const [tracks, options] = engine.load.mock.calls[0]
    expect(options).toEqual({ index: 1 })
    expect(tracks[1]).toMatchObject({ title: 'Song 2', artworkURL: 'http://jf.example/Items/jf-2/Images/Primary?maxWidth=600' })
    expect(tracks[1].artworkURL).not.toContain('token')
    expect(state.sources[tracks[1].id]).toContain('/Audio/jf-2/main.m3u8')
  })

  it('signs in and asks about an unencrypted address once per queue, not once per song', async () => {
    const { music, signIn, mayReach } = setup()
    await music.play(songs('1'))
    await music.addToQueue(songs('2'))
    await music.playNext(songs('3'))
    expect(signIn).toHaveBeenCalledTimes(1)
    expect(mayReach).toHaveBeenCalledTimes(1)
    await music.clear()
    await music.play(songs('4'))
    expect(signIn).toHaveBeenCalledTimes(2)
    expect(mayReach).toHaveBeenCalledTimes(2)
  })

  it('leaves the queue alone and says why when the sign-in fails or the address is declined', async () => {
    const { queue, music, engine, signIn, mayReach } = setup()
    signIn.mockRejectedValueOnce(new ApiError('invalid', 'needs the password', 409, { passwordRequired: true }))
    await expect(music.play(songs('1'))).rejects.toMatchObject({ body: { passwordRequired: true } })
    mayReach.mockResolvedValueOnce(false)
    await expect(music.play(songs('1'))).rejects.toMatchObject({ message: expect.stringContaining('https://') })
    expect(engine.load).not.toHaveBeenCalled()
    expect(queue.getSnapshot()).toMatchObject({ queue: [], state: 'idle' })
    await music.play(songs('1'))
    expect(engine.load).toHaveBeenCalledTimes(1)
  })

  it('shuffles what follows the current song and restores the order around it, duplicates included', async () => {
    const { queue, music, keys, state } = setup({ random: () => 0 })
    await music.play(songs('1', '2', '2', '3', '4'), { index: 1 })
    await music.setShuffle(true)
    expect(keys().slice(0, 2)).toEqual(['1', '2'])
    expect([...keys()].sort()).toEqual(['1', '2', '2', '3', '4'])
    expect(keys()).not.toEqual(['1', '2', '2', '3', '4'])
    expect(state.ids).toEqual(queue.getSnapshot().queue.map((entry) => entry.id))
    await music.setShuffle(false)
    expect(keys()).toEqual(['1', '2', '2', '3', '4'])
    expect(queue.getSnapshot()).toMatchObject({ index: 1, shuffle: false })
  })

  it('starts a shuffled play on the chosen song, or anywhere, with every song once', async () => {
    const { queue, music, keys } = setup({ random: () => 0.99 })
    await music.play(songs('1', '2', '3'), { shuffle: true })
    expect(queue.getSnapshot().index).toBe(0)
    expect(keys()[0]).toBe('3')
    await music.play(songs('1', '2', '3'), { index: 1, shuffle: true })
    expect(keys()[0]).toBe('2')
    expect([...keys()].sort()).toEqual(['1', '2', '3'])
    await music.setShuffle(false)
    expect(keys()).toEqual(['1', '2', '3'])
    expect(queue.getSnapshot().current?.key).toBe('2')
  })

  it('puts songs added while shuffled where they were asked for, in both orders', async () => {
    const { music, keys, emit, queue } = setup({ random: () => 0 })
    await music.play(songs('1', '2', '3', '4'), { shuffle: true, index: 0 })
    const shuffled = keys()
    await music.playNext(songs('n'))
    await music.addToQueue(songs('e'))
    expect(keys()).toEqual([shuffled[0], 'n', ...shuffled.slice(1), 'e'])
    emit().onTrack?.(queue.getSnapshot().queue[2].id)
    await music.setShuffle(false)
    expect(keys()).toEqual(['1', 'n', '2', '3', '4', 'e'])
    expect(queue.getSnapshot().current?.key).toBe(shuffled[1])
  })

  it('plays what is added to an empty queue', async () => {
    const { music, engine, keys } = setup()
    await music.addToQueue(songs('1', '2'))
    expect(engine.load).toHaveBeenCalledTimes(1)
    expect(keys()).toEqual(['1', '2'])
  })

  it('follows the engine to another song and keeps progress apart', async () => {
    const { queue, music, emit } = setup()
    await music.play(songs('1', '2'))
    const heard = jest.fn()
    queue.subscribe(heard)
    emit().onProgress?.(12, 200)
    expect(heard).not.toHaveBeenCalled()
    expect(queue.getProgress()).toEqual({ position: 12, duration: 200 })
    emit().onTrack?.(queue.getSnapshot().queue[1].id)
    expect(queue.getSnapshot()).toMatchObject({ index: 1, current: { key: '2' } })
    expect(queue.getProgress()).toEqual({ position: 0, duration: 200 })
    emit().onState?.('playing')
    expect(queue.getSnapshot().state).toBe('playing')
  })

  it('moves and removes songs in step with the engine, and clears when the last goes', async () => {
    const { queue, music, keys, state, engine } = setup()
    await music.play(songs('1', '2', '3'))
    await music.move(2, 0)
    expect(keys()).toEqual(['3', '1', '2'])
    expect(state.ids).toEqual(queue.getSnapshot().queue.map((entry) => entry.id))
    await music.remove(queue.getSnapshot().queue[0].id)
    await music.remove(queue.getSnapshot().queue[1].id)
    expect(keys()).toEqual(['1'])
    await music.remove(queue.getSnapshot().queue[0].id)
    expect(engine.clear).toHaveBeenCalled()
    expect(queue.getSnapshot()).toMatchObject({ queue: [], index: -1, current: null, state: 'idle' })
  })

  it('renews an expired sign-in once for a burst of failures and goes back to where the first one was', async () => {
    const { queue, music, emit, engine, signIn, mayReach, flush } = setup()
    await music.play(songs('1', '2', '3'))
    const [first, second, third] = queue.getSnapshot().queue
    emit().onProgress?.(12, 200)
    emit().onError?.(first.id, 'failed')
    emit().onTrack?.(second.id)
    emit().onError?.(second.id, 'failed')
    emit().onError?.(third.id, 'failed')
    await flush()
    expect(signIn).toHaveBeenCalledTimes(2)
    expect(mayReach).toHaveBeenCalledTimes(1)
    expect(engine.replaceSources).toHaveBeenCalledTimes(1)
    const sources = engine.replaceSources.mock.calls[0][0]
    expect(Object.keys(sources)).toEqual([first.id, second.id, third.id])
    expect(sources[first.id]).not.toBe(engine.load.mock.calls[0][0][0].source)
    expect(engine.skipTo).toHaveBeenCalledWith(first.id)
    expect(engine.seek).toHaveBeenCalledWith(12)
    expect(engine.play).toHaveBeenCalled()
    expect(engine.next).not.toHaveBeenCalled()
    expect(queue.getSnapshot().notice).toBeNull()
  })

  it('leaves a failed song ahead to play in its turn after a renewal', async () => {
    const { queue, music, emit, engine, flush } = setup()
    await music.play(songs('1', '2'))
    emit().onError?.(queue.getSnapshot().queue[1].id, 'failed')
    await flush()
    expect(engine.replaceSources).toHaveBeenCalled()
    expect(engine.skipTo).not.toHaveBeenCalled()
  })

  describe('with a sign-in that still works', () => {
    const steady = () => {
      const all = setup()
      all.signIn.mockImplementation(async () => ({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'steady' }))
      return all
    }

    it('tells about a skipped song without retrying, and stops after three in a row', async () => {
      const { queue, music, emit, engine, flush } = steady()
      await music.play(songs('1', '2', '3', '4'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onError?.(ids[0], 'failed')
      await flush()
      expect(queue.getSnapshot().notice?.message).toBe('“Song 1” could not play, so it was skipped.')
      emit().onTrack?.(ids[1])
      emit().onError?.(ids[1], 'failed')
      emit().onTrack?.(ids[2])
      emit().onError?.(ids[2], 'failed')
      await flush()
      expect(queue.getSnapshot().notice?.message).toBe('Music stopped, because 3 songs in a row could not play.')
      expect(engine.replaceSources).not.toHaveBeenCalled()
      expect(engine.next).not.toHaveBeenCalled()
    })

    it('starts the count again once music plays', async () => {
      const { queue, music, emit, flush } = steady()
      await music.play(songs('1', '2', '3', '4'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onError?.(ids[0], 'failed')
      emit().onTrack?.(ids[1])
      emit().onError?.(ids[1], 'failed')
      emit().onTrack?.(ids[2])
      emit().onProgress?.(1, 200)
      emit().onTrack?.(ids[3])
      emit().onError?.(ids[3], 'failed')
      await flush()
      expect(queue.getSnapshot().notice?.message).toBe('“Song 4” could not play, so it was skipped.')
    })

    it('tells about a failed song ahead when playback passes it', async () => {
      const { queue, music, emit, flush } = steady()
      await music.play(songs('1', '2', '3'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onError?.(ids[1], 'failed')
      await flush()
      expect(queue.getSnapshot().notice).toBeNull()
      emit().onTrack?.(ids[2])
      expect(queue.getSnapshot().notice?.message).toBe('“Song 2” could not play, so it was skipped.')
    })

    it('counts the failed songs ahead that the end of the queue passes', async () => {
      const { queue, music, emit, flush } = steady()
      await music.play(songs('1', '2', '3'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onError?.(ids[1], 'failed')
      emit().onError?.(ids[2], 'failed')
      await flush()
      emit().onState?.('ended')
      expect(queue.getSnapshot().notice?.message).toBe('2 songs could not play, so they were skipped.')
    })

    it('tries again from the first failure when Play is pressed after a stop', async () => {
      const { queue, music, emit, engine, flush } = steady()
      await music.play(songs('1', '2'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onProgress?.(30, 200)
      emit().onError?.(ids[0], 'failed')
      emit().onTrack?.(ids[1])
      emit().onState?.('paused')
      await flush()
      await music.toggle()
      expect(engine.skipTo).toHaveBeenCalledWith(ids[0])
      expect(engine.seek).toHaveBeenCalledWith(30)
      expect(engine.play).toHaveBeenCalled()
    })
  })

  it('says once that music stopped while the network is gone, and lets the song playing finish when one ahead fails', async () => {
    const { queue, music, emit, engine, signIn, flush } = setup()
    await music.play(songs('1', '2', '3'))
    const ids = queue.getSnapshot().queue.map((entry) => entry.id)
    signIn.mockRejectedValue(new TypeError('Network request failed'))
    emit().onError?.(ids[1], 'failed')
    await flush()
    expect(engine.pause).not.toHaveBeenCalled()
    emit().onTrack?.(ids[2])
    emit().onError?.(ids[2], 'failed')
    await flush()
    emit().onError?.(ids[2], 'failed')
    await flush()
    expect(engine.pause).toHaveBeenCalled()
    const notice = queue.getSnapshot().notice
    expect(notice?.message).toBe('Music stopped, because the Jellyfin sign-in could not be renewed.')
    // Play after the network returns starts again at the first song that failed.
    signIn.mockResolvedValue({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'back' })
    emit().onState?.('paused')
    await music.toggle()
    expect(engine.skipTo).toHaveBeenCalledWith(ids[1])
  })

  it('goes back to a failed song ahead when the queue ended before it', async () => {
    const { queue, music, emit, engine, signIn, flush } = setup()
    signIn.mockImplementation(async () => ({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'steady' }))
    await music.play(songs('1', '2'))
    const ids = queue.getSnapshot().queue.map((entry) => entry.id)
    emit().onError?.(ids[1], 'failed')
    await flush()
    emit().onProgress?.(5, 200)
    emit().onState?.('ended')
    await music.toggle()
    expect(engine.skipTo).toHaveBeenCalledWith(ids[1])
  })

  it('stops with the reason when the sign-in cannot be renewed', async () => {
    const { queue, music, emit, engine, signIn, flush } = setup()
    await music.play(songs('1'))
    signIn.mockRejectedValueOnce(new ApiError('invalid', 'Jellyfin is not connected.', 409))
    emit().onError?.(queue.getSnapshot().queue[0].id, 'failed')
    await flush()
    expect(engine.pause).toHaveBeenCalled()
    expect(queue.getSnapshot().notice?.message).toBe('Jellyfin is not connected.')
  })

  it('forgets the queue and the sign-in on sign-out, and drops a play that was still signing in', async () => {
    const { queue, music, engine, signIn } = setup()
    let answer: (value: Awaited<ReturnType<typeof signIn>>) => void = () => undefined
    signIn.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const pending = music.play(songs('1'))
    await music.clear()
    queue.connect(null)
    answer({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'old' })
    await pending
    expect(engine.load).not.toHaveBeenCalled()
    expect(engine.clear).toHaveBeenCalled()
    await expect(music.play(songs('1'))).rejects.toMatchObject({ kind: 'unauthorized' })
  })

  it('takes an engine that emptied itself as a cleared queue', async () => {
    const { queue, music, emit } = setup()
    await music.play(songs('1'))
    emit().onTrack?.(null)
    expect(queue.getSnapshot()).toMatchObject({ queue: [], current: null, state: 'idle' })
  })

  it('starts again from the top after the queue ended, and turns a refused control into a notice', async () => {
    const { queue, music, emit, engine } = setup()
    await music.play(songs('1', '2'))
    emit().onState?.('ended')
    await music.toggle()
    expect(engine.skipTo).toHaveBeenCalledWith(queue.getSnapshot().queue[0].id)
    expect(engine.play).toHaveBeenCalled()
    engine.next.mockRejectedValueOnce(new Error('native'))
    await music.next()
    expect(queue.getSnapshot().notice?.message).toBe('Music did not respond. Try again.')
  })
})
