import { ApiError } from '@/api/client'
import type { AudioItem } from '@/api/jellyfin'
import { createAccount } from '@/player/account'
import type { MusicEngine, MusicEvents, MusicTrack } from '@/player/music-engine'
import { createMusicQueue, type Song } from '@/player/music-queue'

// An engine that keeps its queue as ids and lets a test speak for it.
function fakeEngine() {
  const subscribers = new Set<MusicEvents>()
  // Speaks to every subscriber at once, as the real engine does.
  const events: Required<MusicEvents> = {
    onTrack: (id) => subscribers.forEach((e) => e.onTrack?.(id)),
    onState: (state) => subscribers.forEach((e) => e.onState?.(state)),
    onProgress: (position, duration) => subscribers.forEach((e) => e.onProgress?.(position, duration)),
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
function setup({ random = (): number => 0.5, library = [] as AudioItem[], late = 0 as number | ((ids: string[]) => number), gate = (_ids: string[]): Response | Promise<Response | void> | void => undefined, heard = jest.fn((_items: AudioItem[]) => undefined), favourite = jest.fn() } = {}) {
  const fake = fakeEngine()
  const signIn = jest.fn(async () => ({ serverURL: 'http://jf.example', userId: 'u1', accessToken: `token-${++tokens}` }))
  const mayReach = jest.fn(async () => true)
  // Jellyfin answers every report; the reports themselves are tested in music-reports.test.ts.
  const fetcher = jest.fn(async (url: string, _init?: RequestInit) => {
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
  const account = createAccount(signIn, mayReach)
  queue.connect(account)
  queue.start()
  const keys = () => queue.getSnapshot().queue.map((entry) => entry.key)
  // A few turns of the event loop, enough for a sign-in and a Jellyfin answer.
  const flush = async () => {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { ...fake, queue, account, signIn, mayReach, fetcher, keys, flush, heard, favourite, music: queue.actions }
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
    queue.connect(null)
    answer({ serverURL: 'http://jf.example', userId: 'u1', accessToken: 'old' })
    await pending
    expect(engine.load).not.toHaveBeenCalled()
    expect(engine.clear).toHaveBeenCalled()
    await expect(music.play(songs('1'))).rejects.toMatchObject({ kind: 'unauthorized' })
  })

  it('asks the next account about an unencrypted address itself, even when the last one answers late', async () => {
    const { queue, music, engine, mayReach, flush } = setup()
    let answer: (allowed: boolean) => void = () => undefined
    mayReach.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const pending = music.play(songs('1'))
    await flush()
    await music.clear()
    const asked = jest.fn(async () => true)
    queue.connect(createAccount(async () => ({ serverURL: 'http://jf.example', userId: 'u2', accessToken: 'next' }), asked))
    answer(true)
    await pending
    expect(engine.load).not.toHaveBeenCalled()
    await music.play(songs('2'))
    expect(asked).toHaveBeenCalledWith('http://jf.example')
    expect(engine.load.mock.calls[0][0][0].source).toContain('ApiKey=next')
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
    // The failed stop was queued before the renewal and sent after it, so with the new sign-in.
    expect(reports).toEqual([
      ['start', signedIn, 'jf-1'],
      ['/Progress', renewed, 'jf-1'],
      ['/Stopped', renewed, 'jf-1'],
      ['/Stopped', renewed, 'jf-1'],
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
      const { queue, music, account, fetcher, flush } = setup({ heard, library: many.map((s) => ({ Id: s.itemId, NormalizationGain: -6 })), gate: (ids) => (ids.includes('jf-0') ? held.promise : undefined) })
      const pending = music.play(many)
      await flush()
      await music.clear()
      queue.connect(null)
      account.end()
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
      const { queue, music, engine, signIn, mayReach, flush } = setup()
      const left = new AbortController()
      const lookup = later<Song[]>()
      const fromPage = music.play(() => lookup.promise, { signal: left.signal })
      left.abort()
      lookup.resolve(songs('1'))
      await fromPage
      const other = later<Song[]>()
      const beforeSwitch = music.play(() => other.promise)
      queue.connect(createAccount(signIn, mayReach))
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
      const { queue, music, emit, engine, signIn, fetcher, flush } = setup()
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
      expect(signIn.mock.calls.length).toBeLessThanOrEqual(2)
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
      await music.play(songs('1'))
      await flush()
      // Songs still queued are not asked about again.
      expect(asked()).toEqual(['jf-1', 'jf-2', 'jf-1'])
    })

    it.each([
      ['a redirect', new Response(null, { status: 302, headers: { Location: 'https://login.example/' } }), 'redirected'],
      ['a refused sign-in', new Response(null, { status: 401 }), 'unauthorized'],
    ])('fails the start before any address reaches the engine when Jellyfin first answers with %s', async (_name, answer, kind) => {
      const { music, engine } = setup({ gate: () => answer })
      await expect(music.play(songs('1'))).rejects.toMatchObject({ kind })
      expect(engine.load).not.toHaveBeenCalled()
    })
  })
})
