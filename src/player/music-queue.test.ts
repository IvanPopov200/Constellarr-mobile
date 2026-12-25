import { ApiError } from '@/api/client'
import type { AudioItem } from '@/api/jellyfin'
import { createAccount } from '@/player/account'
import { QueueLostError, type MusicEngine, type MusicEvents, type MusicTrack } from '@/player/music-engine'
import { createMusicQueue, type Song } from '@/player/music-queue'

// An engine that keeps its queue as ids and lets a test speak for it.
function fakeEngine() {
  const subscribers = new Set<MusicEvents>()
  // Speaks to every subscriber at once, as the real engine does.
  const events: Required<MusicEvents> = {
    onTrack: (id) => subscribers.forEach((e) => e.onTrack?.(id)),
    onState: (state) => subscribers.forEach((e) => e.onState?.(state)),
    onSilenced: () => subscribers.forEach((e) => e.onSilenced?.()),
    onProgress: (position, duration, sought) => subscribers.forEach((e) => e.onProgress?.(position, duration, sought)),
    onError: (id, message) => subscribers.forEach((e) => e.onError?.(id, message)),
    onFavourite: (id, on) => subscribers.forEach((e) => e.onFavourite?.(id, on)),
  }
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
    setVolumes: jest.fn(async (_volumes: Record<string, number>) => undefined),
    setFavourites: jest.fn(async (_favourites: Record<string, boolean>) => undefined),
    clear: jest.fn(async () => void (state.ids = [])),
    play: jest.fn(async () => undefined),
    pause: jest.fn(async () => undefined),
    seek: jest.fn(async () => undefined),
    next: jest.fn(async () => undefined),
    previous: jest.fn(async () => undefined),
    skipTo: jest.fn(async () => undefined),
    setRepeat: jest.fn(async () => undefined),
    subscribe: jest.fn((next: MusicEvents) => {
      subscribers.add(next)
      return () => void subscribers.delete(next)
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
  albumItemId: 'jf-album',
  format,
  lossless: format === 'flac' || format === 'wavpack',
  albumId: 'b1',
  artistId: 'a1',
})
const songs = (...keys: string[]) => keys.map((key) => song(key))
const conversions = (...keys: string[]) => keys.map((key) => song(key, 'wavpack'))

let tokens = 0
// library is what Jellyfin knows about songs and albums, answered after late milliseconds, which may depend on what is asked.
function setup({ random = (): number => 0.5, library = [] as AudioItem[], late = 0 as number | ((ids: string[]) => number), gate = (_ids: string[]): Response | Promise<Response | void> | void => undefined, verify = (_token: string): Response | Promise<Response | void> | void => undefined, heard = jest.fn((_items: AudioItem[]) => undefined), favourite = jest.fn() } = {}) {
  const fake = fakeEngine()
  const signIn = jest.fn(async () => ({ serverURL: 'http://jf.example', userId: 'u1', accessToken: `token-${++tokens}` }))
  const mayReach = jest.fn(async () => true)
  // Jellyfin answers every report; the reports themselves are tested in music-reports.test.ts.
  const fetcher = jest.fn(async (url: string, _init?: RequestInit) => {
    // verify answers a new sign-in's first request, which by default Jellyfin answers.
    if (new URL(url).pathname === '/Users/Me') return (await verify(/Token="([^"]+)"/.exec(String((_init?.headers as Record<string, string>).Authorization))?.[1] ?? '')) || new Response(JSON.stringify({ Id: 'u1' }))
    const ids = new URL(url).pathname === '/Items' ? new URL(url).searchParams.get('ids')?.split(',') : undefined
    if (!ids) return new Response(null, { status: 204 })
    await new Promise((resolve) => setTimeout(resolve, typeof late === 'number' ? late : late(ids)))
    // gate may hold an answer back or give one of its own; an aborted request fails as fetch does.
    const own = await gate(ids)
    if (_init?.signal?.aborted) throw new Error('aborted')
    if (own) return own
    return new Response(JSON.stringify({ Items: library.filter((item) => ids.includes(item.Id)) }))
  })
  const queue = createMusicQueue({ engine: fake.engine, random, fetcher: fetcher as unknown as typeof fetch, reading: () => heard, favourite })
  let account = createAccount(signIn, mayReach, fetcher as unknown as typeof fetch)
  const connect = () => queue.connect(() => (account = createAccount(signIn, mayReach, fetcher as unknown as typeof fetch)))
  void connect()
  queue.start()
  const keys = () => queue.getSnapshot().queue.map((entry) => entry.key)
  // A few turns of the event loop, enough for a sign-in and a Jellyfin answer.
  const flush = async () => {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { ...fake, queue, account: () => account, connect, signIn, mayReach, fetcher, keys, flush, heard, favourite, music: queue.actions }
}

describe('music queue', () => {
  it('plays songs from an index, with sources, artwork without a token, and what converts', async () => {
    const { queue, music, engine, state } = setup()
    await music.play([song('1'), song('2', 'wavpack'), song('3')], { index: 1 })
    expect(queue.getSnapshot()).toMatchObject({ index: 1, current: { key: '2', converted: true, format: 'wavpack' }, state: 'buffering' })
    expect(queue.getSnapshot().queue[0].converted).toBe(false)
    const [tracks, options] = engine.load.mock.calls[0]
    expect(options).toEqual({ index: 1 })
    expect(tracks[1]).toMatchObject({ title: 'Song 2', artworkURL: 'http://jf.example/Items/jf-album/Images/Primary?maxWidth=600' })
    expect(tracks[1].artworkURL).not.toContain('token')
    // A conversion has no file format for the engine to check.
    expect(tracks.map((track) => track.format)).toEqual(['flac', undefined, 'flac'])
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

    it('tries an original that fails once as a conversion, and converts its format from then on', async () => {
      const { queue, music, emit, engine, flush } = steady()
      await music.play([song('1', 'alac'), song('2', 'alac'), song('3')])
      const [first, second] = queue.getSnapshot().queue
      emit().onProgress?.(9, 200)
      emit().onError?.(first.id, 'failed')
      emit().onTrack?.(second.id)
      await flush()
      const sources = engine.replaceSources.mock.calls[0][0]
      expect(Object.keys(sources)).toEqual([first.id, second.id])
      expect(sources[first.id]).toContain('/main.m3u8')
      expect(queue.getSnapshot().queue.map((entry) => entry.converted)).toEqual([true, true, false])
      expect(engine.skipTo).toHaveBeenCalledWith(first.id)
      expect(engine.seek).toHaveBeenCalledWith(9)
      expect(queue.getSnapshot().notice).toBeNull()
      // The conversion failing too is a skip, and the next queue starts the format converted.
      emit().onTrack?.(first.id)
      emit().onError?.(first.id, 'failed')
      await flush()
      expect(queue.getSnapshot().notice?.message).toBe('“Song 1” could not play, so it was skipped.')
      await music.play([song('4', 'alac')])
      expect(queue.getSnapshot().queue[0].converted).toBe(true)
      expect(engine.load.mock.calls.at(-1)?.[0][0].source).toContain('/main.m3u8')
    })

    it('tells about a skipped song without retrying, and stops after three in a row', async () => {
      const { queue, music, emit, engine, flush } = steady()
      await music.play(conversions('1', '2', '3', '4'))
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
      await music.play(conversions('1', '2', '3', '4'))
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
      await music.play(conversions('1', '2', '3'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onError?.(ids[1], 'failed')
      await flush()
      expect(queue.getSnapshot().notice).toBeNull()
      emit().onTrack?.(ids[2])
      expect(queue.getSnapshot().notice?.message).toBe('“Song 2” could not play, so it was skipped.')
    })

    it('counts the failed songs ahead that the end of the queue passes', async () => {
      const { queue, music, emit, flush } = steady()
      await music.play(conversions('1', '2', '3'))
      const ids = queue.getSnapshot().queue.map((entry) => entry.id)
      emit().onError?.(ids[1], 'failed')
      emit().onError?.(ids[2], 'failed')
      await flush()
      emit().onState?.('ended')
      expect(queue.getSnapshot().notice?.message).toBe('2 songs could not play, so they were skipped.')
    })

    it('tries again from the first failure when Play is pressed after a stop', async () => {
      const { queue, music, emit, engine, flush } = steady()
      await music.play(conversions('1', '2'))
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
    void queue.connect(null)
    answer({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'old' })
    await pending
    expect(engine.load).not.toHaveBeenCalled()
    expect(engine.clear).toHaveBeenCalled()
    await expect(music.play(songs('1'))).rejects.toMatchObject({ kind: 'unauthorized' })
  })

  it('asks the next account about an unencrypted address itself, even when the last one answers late', async () => {
    const { queue, music, engine, mayReach, fetcher, flush } = setup()
    let answer: (allowed: boolean) => void = () => undefined
    mayReach.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const pending = music.play(songs('1'))
    await flush()
    await music.clear()
    const asked = jest.fn(async () => true)
    void queue.connect(() => createAccount(async () => ({ serverURL: 'http://jf.example', userId: 'u2', accessToken: 'next' }), asked, fetcher as unknown as typeof fetch))
    answer(true)
    await pending
    expect(engine.load).not.toHaveBeenCalled()
    await music.play(songs('2'))
    expect(asked).toHaveBeenCalledWith('http://jf.example')
    expect(engine.load.mock.calls[0][0][0].source).toContain('ApiKey=next')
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

  it('reports each song under the sign-in in force, and still stops the playing one when the queue is cleared', async () => {
    const { queue, music, emit, fetcher, flush } = setup()
    await music.play(songs('1', '2'))
    const [first] = queue.getSnapshot().queue
    emit().onTrack(first.id)
    emit().onState('playing')
    for (let second = 0; second <= 30; second++) emit().onProgress(second, 200)
    emit().onState('paused')
    emit().onError(first.id, 'Unauthorized')
    await flush()
    // The renewal plays the song again from where it was, which carries on the same listen.
    emit().onState('playing')
    emit().onProgress(31, 200)
    await music.clear()
    emit().onState('idle')
    emit().onTrack(null)
    await flush()
    const reports = fetcher.mock.calls.filter(([url]) => url.includes('/Sessions/')).map(([url, init]) => [url.split('/Sessions/Playing')[1] || 'start', /Token="([^"]+)"/.exec(String((init?.headers as Record<string, string>).Authorization))?.[1], JSON.parse(String(init?.body)).ItemId])
    const [signedIn, renewed] = [reports[0][1], reports.at(-1)?.[1]]
    expect(renewed).not.toBe(signedIn)
    // Each report goes out with the sign-in current when it is sent: the first under the first, the last under the renewed one.
    expect(reports.map(([event, , item]) => [event, item])).toEqual([
      ['start', 'jf-1'],
      ['/Progress', 'jf-1'],
      ['/Stopped', 'jf-1'],
      ['/Stopped', 'jf-1'],
    ])
  })

  describe('favourites', () => {
    it('hands on what Jellyfin says about queued songs and albums, and lends its sign-in only while music is queued', async () => {
      const library = [{ Id: 'jf-1', AlbumId: 'jb', UserData: { IsFavorite: true } }, { Id: 'jb', UserData: { IsFavorite: false } }]
      const { queue, music, heard } = setup({ library })
      expect(queue.signedIn()).toBeNull()
      await music.play(songs('1'))
      expect(heard).toHaveBeenCalledWith(library)
      expect(queue.signedIn()).toMatchObject({ accessToken: expect.stringMatching(/^token-/) })
      await music.clear()
      expect(queue.signedIn()).toBeNull()
    })

    it('shows each queued copy of a song as a favourite on the lock screen, and hands a press there up by its Jellyfin item', async () => {
      const { queue, music, engine, emit, favourite } = setup()
      queue.setFavourites({ 'jf-1': true })
      await music.play(songs('1', '2', '1'))
      const [first, second, again] = queue.getSnapshot().queue
      expect(engine.setFavourites).toHaveBeenCalledWith({ [first.id]: true, [again.id]: true })
      engine.setFavourites.mockClear()
      queue.setFavourites({ 'jf-1': true, 'jf-2': true })
      expect(engine.setFavourites).toHaveBeenCalledWith({ [second.id]: true })
      emit().onFavourite(again.id, false)
      expect(favourite).toHaveBeenCalledWith('jf-1', false)
      // Jellyfin refused: the hearts go back, and the one the press flipped is shown again.
      engine.setFavourites.mockClear()
      queue.setFavourites({ 'jf-1': true, 'jf-2': true })
      expect(engine.setFavourites).toHaveBeenCalledWith({ [again.id]: true })
    })
  })

  describe('loudness', () => {
    // An album measured at -9 dB, its songs between -6 and -10; song 9 is on another album.
    const library: AudioItem[] = [
      { Id: 'al', NormalizationGain: -9 },
      { Id: 'jf-1', AlbumId: 'al', NormalizationGain: -6 },
      { Id: 'jf-2', AlbumId: 'al', NormalizationGain: -8 },
      { Id: 'jf-3', AlbumId: 'al', NormalizationGain: -10 },
      { Id: 'jf-9', AlbumId: 'other', NormalizationGain: -14 },
    ]
    const at = (decibels: number) => expect.closeTo(10 ** (decibels / 20), 5)
    const other = { ...song('9'), albumId: 'b9' }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    it('levels an album with its own gain before the first song starts, and a song added from elsewhere with its own', async () => {
      const { queue, music, engine } = setup({ library })
      await music.play(songs('1', '2', '3'))
      expect(engine.load.mock.calls[0][0].map((track) => track.volume)).toEqual([at(-5), at(-5), at(-5)])
      await music.addToQueue([other])
      await wait(20)
      expect(engine.setVolumes).toHaveBeenLastCalledWith({ [queue.getSnapshot().queue[3].id]: at(-10) })
    })

    it('gives the songs after the playing one their own gains when shuffled, and leaves the playing one as it started', async () => {
      const { queue, music, engine } = setup({ library })
      await music.play(songs('1', '2', '3'))
      await music.setShuffle(true)
      const [first, ...rest] = queue.getSnapshot().queue
      const changed = engine.setVolumes.mock.calls.at(-1)?.[0] ?? {}
      expect(Object.keys(changed)).not.toContain(first.id)
      expect(rest.map((entry) => changed[entry.id])).toEqual(rest.map((entry) => ({ 'jf-2': at(-4), 'jf-3': at(-6) })[entry.itemId]))
    })

    it('clears the queue and says why when the engine lost it while volumes were handed over', async () => {
      const { queue, music, engine } = setup({ library })
      await music.play(songs('1', '2'))
      engine.setVolumes.mockRejectedValueOnce(new QueueLostError())
      await music.addToQueue([other])
      await wait(20)
      expect(queue.getSnapshot()).toMatchObject({ queue: [], notice: { message: expect.stringContaining('cleared') } })
    })

    it('starts without loudness that comes late, then hands it over, the playing song included', async () => {
      // The songs answer at once, as the start needs; their album takes half a second.
      const { queue, music, engine } = setup({ library, late: (ids) => (ids.includes('al') ? 500 : 0) })
      const started = Date.now()
      await music.play(songs('1', '2'))
      expect(Date.now() - started).toBeLessThan(450)
      expect(engine.load.mock.calls[0][0].map((track) => track.volume)).toEqual([undefined, undefined])
      expect(engine.setVolumes).not.toHaveBeenCalled()
      await wait(400)
      const [first, second] = queue.getSnapshot().queue
      expect(engine.setVolumes).toHaveBeenCalledWith({ [first.id]: at(-5), [second.id]: at(-5) })
    })

    it('asks in batches starting from the song played first, and for each album once', async () => {
      const many = Array.from({ length: 250 }, (_, i) => song(String(i)))
      const { music, fetcher, flush } = setup({ library: [{ Id: 'al', NormalizationGain: -9 }, ...many.map((s) => ({ Id: s.itemId, AlbumId: 'al', NormalizationGain: -6 }))] })
      await music.play(many, { index: 120 })
      await flush()
      const asked = fetcher.mock.calls.map(([url]) => new URL(url)).filter((url) => url.pathname === '/Items').map((url) => url.searchParams.get('ids')?.split(',') ?? [])
      expect(asked.map((ids) => ids.length)).toEqual([100, 1, 100, 50])
      expect(asked[0][0]).toBe('jf-120')
      expect(asked[1]).toEqual(['al'])
    })

    it('plays songs Jellyfin has not measured unchanged', async () => {
      const { music, engine, flush } = setup()
      await music.play(songs('1', '2'))
      await flush()
      expect(engine.load.mock.calls[0][0].map((track) => track.volume)).toEqual([undefined, undefined])
      expect(engine.setVolumes).not.toHaveBeenCalled()
    })
  })

  describe('races', () => {
    const later = <T = void>() => {
      let resolve!: (value: T) => void
      return { promise: new Promise<T>((done) => (resolve = done)), resolve }
    }
    const token = (url: string, init?: RequestInit) => /Token="([^"]+)"/.exec(String((init?.headers as Record<string, string> | undefined)?.Authorization))?.[1] ?? new URL(url).searchParams.get('ApiKey')

    it('drops loudness asked for under a sign-in that has since gone, and asks nothing more with it', async () => {
      const held = later()
      const heard = jest.fn()
      const many = Array.from({ length: 101 }, (_, i) => song(String(i)))
      const { queue, music, fetcher, flush } = setup({ heard, library: many.map((s) => ({ Id: s.itemId, NormalizationGain: -6 })), gate: (ids) => (ids.includes('jf-0') ? held.promise : undefined) })
      const pending = music.play(many)
      await flush()
      await music.clear()
      void queue.connect(null)
      held.resolve()
      await pending
      await flush()
      expect(heard).not.toHaveBeenCalled()
      expect(fetcher.mock.calls.filter(([url]) => new URL(url).pathname === '/Items')).toHaveLength(1)
    })

    it('lets the last press win over a play still looking up its songs', async () => {
      const lookup = later<Song[]>()
      const { queue, music, engine, flush } = setup()
      const album = music.play(() => lookup.promise)
      await music.play(songs('1', '2'), { index: 1 })
      lookup.resolve(songs('3', '4', '5'))
      await album
      await flush()
      expect(engine.load).toHaveBeenCalledTimes(1)
      expect(queue.getSnapshot().current?.key).toBe('2')
    })

    it('starts nothing when the page that pressed Play has gone, the account changed, or a film paused music meanwhile', async () => {
      const { music, engine, signIn, connect, flush } = setup()
      const left = new AbortController()
      const lookup = later<Song[]>()
      const fromPage = music.play(() => lookup.promise, { signal: left.signal })
      left.abort()
      lookup.resolve(songs('1'))
      await fromPage
      const other = later<Song[]>()
      const beforeSwitch = music.play(() => other.promise)
      void connect()
      other.resolve(songs('2'))
      await beforeSwitch
      const answer = later<{ serverURL: string; userId: string; accessToken: string }>()
      signIn.mockImplementationOnce(() => answer.promise)
      const signingIn = music.play(songs('3'))
      await music.pause()
      answer.resolve({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'late' })
      await signingIn
      await flush()
      expect(engine.load).not.toHaveBeenCalled()
    })

    it('takes a renewed sign-in for another Jellyfin user as a change of account, and closes the playing song under the old one', async () => {
      const { queue, music, emit, engine, signIn, fetcher, flush } = setup({ verify: (token) => (token === 'theirs' ? new Response(JSON.stringify({ Id: 'someone else' })) : undefined) })
      await music.play(conversions('1', '2'))
      const [first] = queue.getSnapshot().queue
      const before = engine.load.mock.calls[0][0][0].source
      emit().onTrack(first.id)
      emit().onState('playing')
      emit().onProgress(3, 200)
      signIn.mockResolvedValueOnce({ serverURL: 'http://jf.example', userId: 'someone else', accessToken: 'theirs' })
      emit().onError(first.id, 'failed')
      await flush()
      expect(engine.replaceSources).not.toHaveBeenCalled()
      expect(engine.clear).toHaveBeenCalled()
      expect(queue.getSnapshot()).toMatchObject({ queue: [], notice: { message: expect.stringContaining('account changed') } })
      emit().onTrack(null)
      await flush()
      const stops = fetcher.mock.calls.filter(([url]) => url.endsWith('/Sessions/Playing/Stopped'))
      expect(stops.map(([url, init]) => token(url, init))).toEqual([new URL(before).searchParams.get('ApiKey')])
    })

    it('gives the queue new addresses when only the server address changed', async () => {
      const { queue, music, emit, engine, signIn, flush } = setup()
      await music.play(songs('1'))
      const [first] = queue.getSnapshot().queue
      const { accessToken } = (await signIn.mock.results[0].value) as { accessToken: string }
      signIn.mockResolvedValueOnce({ serverURL: 'https://jf.example', userId: 'u1', accessToken })
      emit().onError(first.id, 'failed')
      await flush()
      expect(engine.replaceSources.mock.calls[0]?.[0][first.id]).toMatch(/^https:\/\/jf\.example\//)
    })

    it('goes back to the failed song after a renewal even when the next one played meanwhile', async () => {
      const answer = later<{ serverURL: string; userId: string; accessToken: string }>()
      const { queue, music, emit, engine, signIn, flush } = setup()
      await music.play(songs('1', '2'))
      const [first, second] = queue.getSnapshot().queue
      emit().onTrack(first.id)
      emit().onProgress(40, 200)
      signIn.mockImplementationOnce(() => answer.promise)
      emit().onError(first.id, 'failed')
      emit().onTrack(second.id)
      emit().onProgress(1, 200)
      answer.resolve({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'renewed' })
      await flush()
      expect(engine.skipTo).toHaveBeenCalledWith(first.id)
      expect(engine.seek).toHaveBeenCalledWith(40)
    })

    it('asks for no sign-in for a queue cleared right after a failure', async () => {
      const { queue, music, emit, signIn, mayReach, flush } = setup()
      await music.play(songs('1'))
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await music.clear()
      await flush()
      expect(queue.signedIn()).toBeNull()
      expect(mayReach).toHaveBeenCalledTimes(1)
      expect(signIn).toHaveBeenCalledTimes(1)
    })

    it('puts a song back to full volume when shuffling takes its album gain away and it has none of its own', async () => {
      const library = [{ Id: 'al', NormalizationGain: -9 }, { Id: 'jf-1', AlbumId: 'al', NormalizationGain: -6 }, { Id: 'jf-2', AlbumId: 'al' }, { Id: 'jf-3', AlbumId: 'al', NormalizationGain: -8 }]
      const { queue, music, engine } = setup({ library })
      await music.play(songs('1', '2', '3'))
      await music.setShuffle(true)
      const second = queue.getSnapshot().queue.find((entry) => entry.key === '2')!
      expect(engine.setVolumes.mock.calls.at(-1)?.[0][second.id]).toBe(1)
    })

    it('forgets what Jellyfin said about songs no longer queued', async () => {
      const { music, fetcher, flush } = setup({ library: [{ Id: 'jf-1', NormalizationGain: -6 }, { Id: 'jf-2', NormalizationGain: -6 }] })
      const asked = () => fetcher.mock.calls.map(([url]) => new URL(url)).filter((url) => url.pathname === '/Items').map((url) => url.searchParams.get('ids'))
      await music.play(songs('1'))
      await music.play(songs('2'))
      await music.play(songs('1'))
      await flush()
      expect(asked()).toEqual(['jf-1', 'jf-2', 'jf-1'])
    })

    it.each([
      ['a redirect', new Response(null, { status: 302, headers: { Location: 'https://login.example/' } }), 'redirected'],
      ['a refused sign-in', new Response(null, { status: 401 }), 'unauthorized'],
    ])('fails the start before any address reaches the engine when Jellyfin first answers with %s', async (_name, answer, kind) => {
      const { music, engine } = setup({ verify: () => answer })
      await expect(music.play(songs('1'))).rejects.toMatchObject({ kind })
      expect(engine.load).not.toHaveBeenCalled()
    })
  })

  describe('runs', () => {
    const later = <T = void>() => {
      let resolve!: (value: T) => void
      let reject!: (error: unknown) => void
      return { promise: new Promise<T>((done, fail) => ((resolve = done), (reject = fail))), resolve, reject }
    }
    const redirect = () => new Response(null, { status: 302, headers: { Location: 'https://login.example/' } })
    const tokenOf = (source: string) => new URL(source).searchParams.get('ApiKey')
    const handed = (engine: ReturnType<typeof fakeEngine>['engine']) => [
      ...engine.load.mock.calls.flatMap(([tracks]) => tracks.map((t) => t.source)),
      ...engine.insert.mock.calls.flatMap(([tracks]) => tracks.map((t) => t.source)),
      ...engine.replaceSources.mock.calls.flatMap(([sources]) => Object.values(sources)),
    ]

    it('1: hands no address of a renewal Jellyfin refused, neither to the failed song nor to Play next', async () => {
      let good = ''
      const { queue, music, emit, engine, flush } = setup({ verify: (token) => (good && token !== good ? redirect() : undefined) })
      await music.play(songs('1', '2'))
      good = tokenOf(engine.load.mock.calls[0][0][0].source)!
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      expect(queue.getSnapshot().notice?.message).toContain('redirected')
      await music.playNext(songs('3')).catch(() => undefined)
      await flush()
      expect(handed(engine).map(tokenOf).every((token) => token === good)).toBe(true)
    })

    it('2: keeps a new queue when the engine reports the last one cleared after it started', async () => {
      const { queue, music, emit } = setup()
      await music.play(songs('1'))
      await music.clear()
      await music.play(songs('2'))
      emit().onTrack(null)
      expect(queue.getSnapshot()).toMatchObject({ current: { key: '2' }, queue: [{ key: '2' }] })
    })

    it('3: does not start again over a film that opened while a failed song renewed', async () => {
      const { queue, music, emit, engine, signIn, flush } = setup()
      await music.play(songs('1', '2'))
      emit().onProgress(30, 200)
      const answer = later<{ serverURL: string; userId: string; accessToken: string }>()
      signIn.mockImplementationOnce(() => answer.promise)
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      await music.pause()
      engine.play.mockClear()
      answer.resolve({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'renewed' })
      await flush()
      expect(engine.skipTo).toHaveBeenCalled()
      expect(engine.play).not.toHaveBeenCalled()
    })

    it('4: lets a conversion of the last queue reach nothing of the next one', async () => {
      const { queue, music, emit, engine, signIn, flush } = setup()
      signIn.mockResolvedValue({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'same' })
      // A format no other test has refused yet, so the original gets its try as a conversion.
      await music.play([song('1', 'aac'), song('2', 'aac')])
      emit().onProgress(71, 200)
      const replaced = later<undefined>()
      engine.replaceSources.mockImplementationOnce(() => replaced.promise)
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      expect(engine.replaceSources).toHaveBeenCalled()
      await music.play(songs('3'))
      replaced.resolve(undefined)
      await flush()
      expect(engine.seek).not.toHaveBeenCalled()
      expect(engine.skipTo).not.toHaveBeenCalled()
    })

    it('5: gives a new queue its own renewal, not one still pending for the last', async () => {
      const { queue, music, emit, engine, signIn, flush } = setup()
      await music.play(songs('1'))
      const stuck = later<{ serverURL: string; userId: string; accessToken: string }>()
      signIn.mockImplementationOnce(() => stuck.promise)
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      await music.play(songs('2'))
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      expect(engine.replaceSources).toHaveBeenCalledWith({ [queue.getSnapshot().queue[0].id]: expect.any(String) })
    })

    it('6: asks for a new sign-in after Jellyfin refused the first', async () => {
      let first: string | undefined
      const { music, engine, signIn } = setup({ verify: (token) => ((first ??= token) === token ? new Response(null, { status: 401 }) : undefined) })
      await expect(music.play(songs('1'))).rejects.toMatchObject({ kind: 'unauthorized' })
      await music.play(songs('1'))
      expect(signIn).toHaveBeenCalledTimes(2)
      expect(engine.load).toHaveBeenCalledTimes(1)
    })

    it('7: takes another Jellyfin user under the same connection for a new account, connected at once', async () => {
      let someoneElse = false
      const { queue, music, emit, signIn, flush } = setup({ verify: () => (someoneElse ? new Response(JSON.stringify({ Id: 'someone else' })) : undefined) })
      await music.play(songs('1'))
      const old = queue.account()!
      let seen: unknown = 'never'
      old.signal.addEventListener('abort', () => (seen = queue.account()))
      someoneElse = true
      signIn.mockResolvedValueOnce({ serverURL: 'http://jf.example', userId: 'someone else', accessToken: 'theirs' })
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      expect(old.signal.aborted).toBe(true)
      expect(seen).not.toBe(old)
      expect(seen).toBe(queue.account())
      expect(queue.getSnapshot()).toMatchObject({ queue: [], notice: { message: expect.stringContaining('account changed') } })
    })

    it('8: ends a lookup with the press, so a page or account gone meanwhile stops it', async () => {
      const { music, connect } = setup()
      let seen: AbortSignal | undefined
      const lookup = later<Song[]>()
      const pending = music.play((signal) => ((seen = signal), lookup.promise))
      await connect()
      expect(seen?.aborted).toBe(true)
      lookup.resolve(songs('1'))
      await pending
    })

    it('9: swallows a refusal of a later loudness request', async () => {
      const unhandled = jest.fn()
      process.on('unhandledRejection', unhandled)
      const many = Array.from({ length: 101 }, (_, i) => song(String(i)))
      const { music, flush } = setup({ gate: (ids) => (ids.includes('jf-100') ? new Response(null, { status: 401 }) : undefined) })
      await music.play(many)
      await flush()
      await new Promise<void>((resolve) => setImmediate(() => resolve()))
      process.off('unhandledRejection', unhandled)
      expect(unhandled).not.toHaveBeenCalled()
    })

    it('10: adds Play next and Add to queue to a press still looking up its songs', async () => {
      const lookup = later<Song[]>()
      const { music, keys } = setup()
      const album = music.play(() => lookup.promise)
      await music.playNext(songs('x'))
      await music.addToQueue(songs('y'))
      lookup.resolve(songs('1', '2'))
      await album
      expect(keys()).toEqual(['1', 'x', '2', 'y'])
    })

    // A film opened while music was still getting ready used to start it under the film: whatever the press is waiting for, a
    // pause keeps it from playing, and nothing reaches the engine after it.
    it.each(['the lookup', 'the sign-in', 'the "Not encrypted" question', 'the first answer under the sign-in', 'the loudness'] as const)(
      'pauses a start that is waiting for %s, so nothing plays',
      async (point) => {
        const held = later<unknown>()
        const lookup = point === 'the lookup' ? held : undefined
        const { music, engine, signIn, mayReach, flush } = setup({
          verify: () => (point === 'the first answer under the sign-in' ? (held.promise as Promise<void>) : undefined),
          gate: () => (point === 'the loudness' ? (held.promise as Promise<void>) : undefined),
        })
        if (point === 'the sign-in') signIn.mockImplementationOnce(() => held.promise as Promise<{ serverURL: string; userId: string; accessToken: string }>)
        if (point === 'the "Not encrypted" question') mayReach.mockImplementationOnce(() => held.promise as Promise<boolean>)
        const start = music.play(lookup ? () => lookup.promise as Promise<Song[]> : songs('1', '2'))
        await flush()
        await music.pause()
        held.resolve(point === 'the lookup' ? songs('1', '2') : point === 'the sign-in' ? { serverURL: 'http://jf.example', userId: 'u1', accessToken: 'late' } : true)
        await start
        await flush()
        await new Promise((resolve) => setTimeout(resolve, 350))
        expect(engine.load).not.toHaveBeenCalled()
        expect(engine.play).not.toHaveBeenCalled()
      },
    )

    it('12: keeps no loudness that arrives for songs removed meanwhile', async () => {
      const held = later()
      const { queue, music, fetcher, flush } = setup({ library: [{ Id: 'jf-1' }, { Id: 'jf-2' }], gate: (ids) => (ids.includes('jf-2') ? held.promise : undefined), late: 0 })
      const asked = () => fetcher.mock.calls.map(([url]) => new URL(url)).filter((url) => url.pathname === '/Items').flatMap((url) => url.searchParams.get('ids')!.split(','))
      const started = music.play(songs('1', '2'))
      await flush()
      await new Promise((resolve) => setTimeout(resolve, 350))
      await started
      await music.remove(queue.getSnapshot().queue[1].id)
      held.resolve()
      await flush()
      await music.addToQueue(songs('2'))
      await flush()
      expect(asked().filter((id) => id === 'jf-2')).toHaveLength(2)
    })
  })

  describe('sinks', () => {
    const yields = async (count: number) => {
      for (let i = 0; i < count; i++) await Promise.resolve()
    }
    // Whatever microtask a sign-out lands on, nothing reaches the engine for the account it ended.
    const after = (engine: ReturnType<typeof fakeEngine>['engine'], signedOut: () => boolean) => {
      const late: string[] = []
      for (const name of ['load', 'insert', 'replaceSources', 'play', 'skipTo', 'seek'] as const) {
        const real = engine[name].getMockImplementation()!
        ;(engine[name] as jest.Mock).mockImplementation((...args: unknown[]) => (signedOut() && late.push(name), (real as (...a: unknown[]) => unknown)(...args)))
      }
      return late
    }

    it.each([0, 1, 2, 3, 4, 5, 6, 8])('hands nothing to the engine for an account signed out while loudness ran late, %i microtasks on', async (count) => {
      jest.useFakeTimers()
      try {
        const { queue, music, engine } = setup({ gate: () => new Promise(() => undefined) })
        let out = false
        const late = after(engine, () => out)
        const started = music.play(songs('1'))
        await jest.advanceTimersByTimeAsync(10)
        jest.advanceTimersByTime(290)
        await yields(count)
        out = true
        await Promise.all([started, queue.connect(null)])
        expect(late).toEqual([])
        expect(queue.getSnapshot().queue).toEqual([])
      } finally {
        jest.useRealTimers()
      }
    })

    it.each([0, 1, 2, 3, 4, 6])('adds nothing to the engine for an account signed out while the addition signed in, %i microtasks on', async (count) => {
      const { queue, music, engine } = setup()
      await music.play(songs('1'))
      let out = false
      const late = after(engine, () => out)
      const adding = music.addToQueue(songs('2'))
      await yields(count)
      out = true
      await Promise.all([adding, queue.connect(null)])
      expect(late).toEqual([])
    })

    it.each([0, 1, 2, 3, 4, 6])('hands nothing to the engine once Jellyfin named another user in parallel, %i microtasks on', async (count) => {
      let other: (response: Response) => void = () => undefined
      let asked = 0
      const { queue, music, engine, flush } = setup({ verify: () => (++asked === 2 ? new Promise<Response>((resolve) => (other = resolve)) : undefined), gate: () => new Promise(() => undefined) })
      const old = queue.account()!
      let out = false
      const late = after(engine, () => out)
      const started = music.play(songs('1'))
      await flush()
      const parallel = old.hold().signedIn().catch(() => undefined)
      await flush()
      other(new Response(JSON.stringify({ Id: 'someone else' })))
      await yields(count)
      out = old.signal.aborted
      await new Promise((resolve) => setTimeout(resolve, 350))
      await Promise.all([started, parallel])
      if (old.signal.aborted) expect(late).toEqual([])
      expect(queue.account()).not.toBe(old)
    })

    it('does not play after the end when a film opened while the first song was being found', async () => {
      const { queue, music, emit, engine } = setup()
      await music.play(songs('1', '2'))
      emit().onState('ended')
      let skipped: () => void = () => undefined
      engine.skipTo.mockImplementationOnce(() => new Promise<undefined>((resolve) => (skipped = () => resolve(undefined))))
      engine.play.mockClear()
      const replay = music.toggle()
      await Promise.resolve()
      await music.pause()
      skipped()
      await replay
      expect(queue.getSnapshot().queue).toHaveLength(2)
      expect(engine.play).not.toHaveBeenCalled()
    })

    it.each([
      ['takes back the wish to play on a pause from outside, such as a call', true, 0],
      ['keeps it on any other pause, such as after songs failed', false, 1],
    ])('%s, so a renewal plays again only then', async (_name, outside, plays) => {
      const { queue, music, emit, engine, flush } = setup()
      await music.play(songs('1', '2'))
      emit().onState('playing')
      emit().onProgress(30, 200)
      if (outside) emit().onSilenced()
      emit().onState('paused')
      engine.play.mockClear()
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      expect(engine.skipTo).toHaveBeenCalled()
      expect(engine.play).toHaveBeenCalledTimes(plays)
    })

    it('puts a reorder the engine refused back as it was and says so, and clears only a queue the engine lost', async () => {
      const { queue, music, engine, keys } = setup()
      await music.play(songs('1', '2', '3'))
      engine.arrange.mockRejectedValueOnce(new Error('The music engine did not answer.'))
      await music.move(2, 1)
      expect(keys()).toEqual(['1', '2', '3'])
      expect(queue.getSnapshot().notice?.message).toContain('as it was')
      engine.arrange.mockRejectedValueOnce(new QueueLostError())
      await music.move(2, 1)
      expect(queue.getSnapshot()).toMatchObject({ queue: [], notice: { message: expect.stringContaining('cleared') } })
    })

    it('gives what was added to a press that was then cancelled to the queue playing, and leaves no press behind an empty lookup', async () => {
      const { music, keys } = setup()
      await music.play(songs('1'))
      let found: (list: Song[]) => void = () => undefined
      const album = music.play(() => new Promise<Song[]>((resolve) => (found = resolve)))
      await music.addToQueue(songs('2'))
      await music.pause()
      found(songs('9'))
      await album
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(keys()).toEqual(['1', '2'])
      await music.play(async () => [])
      await music.addToQueue(songs('3'))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(keys()).toEqual(['1', '2', '3'])
    })

    it('ends a press still on its way on a pause from outside, such as unplugged headphones', async () => {
      const { queue, music, engine, emit, keys } = setup()
      await music.play(songs('1'))
      emit().onState('paused')
      let found: (list: Song[]) => void = () => undefined
      const album = music.play(() => new Promise<Song[]>((resolve) => (found = resolve)))
      emit().onSilenced()
      found(songs('9'))
      await album
      expect(keys()).toEqual(['1'])
      expect(engine.load).toHaveBeenCalledTimes(1)
      expect(queue.getSnapshot()).toMatchObject({ state: 'paused', notice: null })
    })

    it.each<[string, (page: AbortController, add: () => Promise<void>) => Promise<void>, () => Promise<Song[]>]>([
      ['whose page closed after it', async (page, add) => (await add(), page.abort()), async () => songs('9')],
      ['whose page closed before it', async (page, add) => (page.abort(), add()), async () => songs('9')],
      ['whose songs were not found', async (_page, add) => add(), () => Promise.reject(new ApiError('network', 'offline'))],
      ['that had no songs', async (_page, add) => add(), async () => []],
    ])('keeps an addition made to a press %s, playing next in the queue or on its own', async (_name, during, songsFound) => {
      const { music, engine, keys, flush } = setup()
      for (const [queued, left] of [
        [['1', '2'], ['1', '3', '2']],
        [[], ['3']],
      ]) {
        await music.clear()
        if (queued.length) await music.play(songs(...queued))
        engine.load.mockClear()
        const page = new AbortController()
        let find = () => {}
        const album = music.play(() => new Promise<void>((resolve) => (find = resolve)).then(songsFound), { signal: page.signal }).catch(() => undefined)
        await during(page, () => music.playNext(songs('3')))
        find()
        await album
        await flush()
        expect(keys()).toEqual(left)
        expect(engine.load).toHaveBeenCalledTimes(queued.length ? 0 : 1)
      }
    })

    it.each<[string, (test: ReturnType<typeof setup>) => unknown]>([
      ['its last song is removed', ({ queue, music }) => music.remove(queue.getSnapshot().queue[0].id)],
      ['the engine loses it', ({ emit }) => emit().onState('idle')],
    ])('still starts a press on its way when the queue before it is gone because %s', async (_name, gone) => {
      const test = setup()
      await test.music.play(songs('1'))
      let find = () => {}
      const album = test.music.play(() => new Promise<Song[]>((resolve) => (find = () => resolve(songs('9')))))
      await gone(test)
      expect(test.keys()).toEqual([])
      find()
      await album
      expect(test.keys()).toEqual(['9'])
    })

    it('says so when the songs take too long to load', async () => {
      jest.useFakeTimers()
      try {
        const { music } = setup()
        const started = music.play(() => new Promise<Song[]>(() => undefined)).catch((error: unknown) => error)
        await jest.advanceTimersByTimeAsync(10_000)
        expect(await started).toMatchObject({ message: expect.stringContaining('did not load within 10 seconds') })
      } finally {
        jest.useRealTimers()
      }
    })

    it('clears the queue and says why when the engine lost it while new addresses were handed over', async () => {
      const { queue, music, engine, emit, flush } = setup()
      await music.play(songs('1', '2'))
      engine.replaceSources.mockRejectedValueOnce(new QueueLostError())
      emit().onError(queue.getSnapshot().queue[0].id, 'failed')
      await flush()
      expect(queue.getSnapshot()).toMatchObject({ queue: [], notice: { message: expect.stringContaining('cleared') } })
    })

    it('says nothing was lost when a control finds the engine empty with nothing queued', async () => {
      const { queue, music, engine } = setup()
      engine.next.mockRejectedValueOnce(new QueueLostError())
      await music.next()
      expect(queue.getSnapshot().notice).toBeNull()
    })

    it('says the music did not start when the engine refused the queue, and shows none', async () => {
      const { queue, music, engine } = setup()
      engine.load.mockRejectedValueOnce(new Error('The music engine did not answer.'))
      await expect(music.play(songs('1', '2'))).rejects.toThrow('did not start')
      expect(queue.getSnapshot().queue).toEqual([])
    })

    it('puts back a refused reorder around songs the engine took meanwhile', async () => {
      const { music, engine, keys } = setup()
      await music.play(songs('1', '2', '3'))
      let refuse: () => void = () => undefined
      engine.arrange.mockImplementationOnce(() => new Promise((_, reject) => (refuse = () => reject(new Error('The music engine did not answer.')))))
      const moving = music.move(2, 1)
      await music.addToQueue(songs('4'))
      refuse()
      await moving
      expect(keys()).toEqual(['1', '2', '3', '4'])
    })

    it('settles changes in the order they were sent, however they are answered', async () => {
      const { music, engine, keys } = setup()
      await music.play(songs('1', '2', '3'))
      const answers: { resolve: () => void; reject: () => void }[] = []
      engine.arrange.mockImplementation(() => new Promise<undefined>((resolve, reject) => answers.push({ resolve: () => resolve(undefined), reject: () => reject(new Error('refused')) })))
      const moves = [music.move(0, 1), music.move(0, 2), music.move(0, 1)]
      expect(keys()).toEqual(['3', '1', '2'])
      // An order stopped for a newer one is answered after it.
      answers[1].resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
      answers[0].resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
      answers[2].reject()
      await Promise.all(moves)
      expect(keys()).toEqual(['1', '3', '2'])
    })

    it('follows the engine onto a song a refused removal brings back', async () => {
      const { queue, music, engine, emit } = setup()
      await music.play(songs('1', '2'))
      const second = queue.getSnapshot().queue[1].id
      let refuse: () => void = () => undefined
      engine.remove.mockImplementationOnce(() => new Promise((_, reject) => (refuse = () => reject(new Error('The music engine did not answer.')))))
      const removing = music.remove(second)
      emit().onTrack(second)
      refuse()
      await removing
      expect(queue.getSnapshot().current?.id).toBe(second)
    })

    it('does not take music that started before a pause for a wish to play', async () => {
      const { music, engine, emit, flush } = setup()
      await music.play(songs('1', '2'))
      let paused: () => void = () => undefined
      engine.pause.mockImplementationOnce(() => new Promise<undefined>((resolve) => (paused = () => resolve(undefined))))
      const pausing = music.pause()
      emit().onState('playing')
      paused()
      await pausing
      engine.play.mockClear()
      emit().onError(engine.load.mock.calls[0][0][0].id, 'failed')
      await flush()
      expect(engine.play).not.toHaveBeenCalled()
    })

    it('plays a row of the queue that is tapped, also from a pause', async () => {
      const { queue, music, engine } = setup()
      await music.play(songs('1', '2'))
      await music.pause()
      engine.play.mockClear()
      await music.skipTo(queue.getSnapshot().queue[1].id)
      expect(engine.skipTo).toHaveBeenCalledWith(queue.getSnapshot().queue[1].id)
      expect(engine.play).toHaveBeenCalled()
    })
  })
})
