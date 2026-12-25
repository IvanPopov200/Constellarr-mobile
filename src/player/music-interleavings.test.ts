import { Platform } from 'react-native'
import { PlayerQueue, TrackPlayer, type TrackItem } from 'react-native-nitro-player'

import { createAccount, type Account } from '@/player/account'
import { QueueLostError, type MusicEngine, type MusicTrack } from '@/player/music-engine'
import { createMusicQueue, type Song } from '@/player/music-queue'
import { fakeNitro } from '@/player/nitro-fake'
import { musicEngine } from '@/player/nitro-music'

// The real queue, reports and engine adapter on the shared native fake and a fake Constellarr and Jellyfin. Every held call
// settles in an order a seeded generator picks, music really plays in virtual time, and random presses and system events come
// in between. An independent model of what the person asked for is compared at every step. MUSIC_RUNS runs more, MUSIC_SEED
// replays the runs up to a seed and traces it, MUSIC_SLOW lets time pass the engine's ten-second deadline.

jest.mock('react-native-nitro-player', () => jest.requireActual('react-native-nitro-player/mock'))

const player = jest.mocked(TrackPlayer)
const lists = jest.mocked(PlayerQueue)
const changeTrack = player.onChangeTrack.mock.calls[0][0]
const changeState = player.onPlaybackStateChange.mock.calls[0][0]
const progressed = player.onPlaybackProgressChange.mock.calls[0][0]

const runs = Number(process.env.MUSIC_RUNS ?? 1500)
const steps = 45

const generator = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const formats = ['flac', 'mp3', 'wavpack', 'opus']
// Eight songs for most presses, and a long album of 120 for presses big enough to measure in two batches.
const catalogue: Song[] = Array.from({ length: 128 }, (_, i) => ({
  key: `k${i}`,
  title: `Song ${i}`,
  artist: 'Artist',
  album: `Album ${i >> 2}`,
  duration: i % 3 === 0 ? 40 : 20,
  cover: null,
  itemId: `i${i}`,
  albumItemId: `al${i >> 2}`,
  format: formats[i % formats.length],
  lossless: i % 4 !== 1,
  albumId: `b${i >> 2}`,
  artistId: 'a',
}))
const library = catalogue.slice(0, 8)
const length = (itemId: string) => catalogue.find((s) => s.itemId === itemId)!.duration
// What the reports count a play from: 30 seconds, or half a shorter song.
const threshold = (itemId: string) => Math.min(30, length(itemId) / 2)

const keyOf = (nativeId: string) => nativeId.split('~')[0]
const tokenOf = (address: string) => new URL(address).searchParams.get('ApiKey') ?? ''
const itemOf = (address: string) => new URL(address).pathname.split('/')[2]
// Runs the work queued to fall between microtasks one microtask apart, then everything else pending, which a real macrotask
// boundary flushes whatever the fake timers do.
const { setImmediate: immediate } = jest.requireActual<{ setImmediate: (callback: () => void) => void }>('timers')
const drain = async (soon: (() => void)[] = []) => {
  for (let i = 0; i < 30 && soon.length > 0; i++) {
    soon.splice(0, 1).forEach((work) => work())
    await Promise.resolve()
  }
  await new Promise<void>((resolve) => immediate(resolve))
}

type Connection = { name: string; origin: string; user: string; token: string | null; expired: Set<string>; page: 'jellyfin' | 'redirect' | 'login' | 'forbidden' }
type Grant = { connection: Connection; user: string; account: Account }
// One stretch of the engine on one track; fresh when the song starts over, as with repeat, rather than going on.
type Visit = { entry: string; item: string; address: string; seconds: number; transitions: number; failed: boolean; fresh: boolean; lost?: boolean }

const outcomes = ['counted listens', 'conversions closed', 'renewals', 'native pauses', 'refused native calls', 'refused engine calls', 'queues lost', 'account changes', 'refused sign-ins', 'second loudness batches', 'repeats', 'seeks', 'songs ended'] as const
type Outcome = (typeof outcomes)[number]

async function scenario(seed: number, tracing: boolean, counts: Map<Outcome, number>) {
  const random = generator(seed)
  const chance = (p: number) => random() < p
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
  const count = (outcome: Outcome) => counts.set(outcome, (counts.get(outcome) ?? 0) + 1)
  const log: string[] = []
  const progress: typeof progressed = (position, duration, sought) => (trace(`progress ${position}/${duration}${sought ? ' sought' : ''}`), progressed(position, duration, sought))
  const problems: string[] = []
  const problem = (text: string) => (tracing && log.push(`  !!! ${text}`), problems.push(`${text} (after: ${log.filter((line) => !line.startsWith(' ')).slice(-6).join(', ')})`))
  const trace = tracing ? (line: string) => log.push(`  · ${line}`) : () => undefined
  // Work to do between two microtasks of whatever is under way.
  const soon: (() => void)[] = []

  // Held work: native calls settle one after another, in the order made; everything else in any order.
  const native: (() => void)[] = []
  const loose: (() => void)[] = []
  const hold = <T>(work: () => T | Promise<T>, line: (() => void)[]) =>
    new Promise<T>((resolve, reject) => line.push(() => void Promise.resolve().then(work).then(resolve, reject)))
  const release = () => {
    const choices = [...(native.length ? ['native'] : []), ...loose.map((_, i) => i)]
    if (choices.length === 0) return false
    const chosen = pick(choices)
    if (chosen === 'native') native.shift()!()
    else loose.splice(chosen as number, 1)[0]()
    return true
  }

  // The native side: the shared fake, every call held, the events the library sends, and a clock that plays.
  jest.clearAllMocks()
  jest.clearAllTimers()
  // Each run plays on one platform; native calls refuse now and then, and on request, but a deletion only when the playlist is
  // gone already. The library's own events pass through a listen's bookkeeping.
  const platform = chance(0.5) ? 'ios' : 'android'
  Platform.OS = platform
  let refuseNext = false
  const refuse = (call: string) => {
    if (call === 'deletePlaylist' || !(refuseNext || chance(0.02))) return false
    refuseNext = false
    count('refused native calls')
    trace(`native ${call} refused`)
    return true
  }
  const fake = fakeNitro({ platform, refuse, changeTrack: (track, reason) => (reason === 'error' ? undefined : follow(track), changeTrack(track, reason)), changeState })
  const state = fake.native
  const { order, track: trackOn } = fake
  let repeat = 'off'
  let position = 0
  let visit: Visit | null = null
  const visits: Visit[] = []
  const follow = (track: TrackItem) => {
    position = 0
    visitOn()
    trace(`native on ${track.id}`)
  }
  // The app's queue, once it exists; a song the library plays while the app shows none is one the engine lost.
  let snapshot = () => ({ queue: [{}] })
  const visitOn = (fresh = false) => {
    const track = trackOn()
    visit = track ? { entry: keyOf(track.id), item: itemOf(track.url), address: track.url, seconds: 0, transitions: 0, failed: false, fresh, lost: snapshot().queue.length === 0 } : null
    if (visit) visits.push(visit)
  }
  const on = (before: TrackItem | undefined) => {
    const track = trackOn()
    if (track && track.id !== before?.id) {
      follow(track)
      changeTrack(track, undefined)
    } else if (track && visit === null) {
      // Back on the song the queue ended on: a new listen of it.
      position = 0
      visitOn(true)
    }
  }
  const sound = (playing: boolean) => {
    if (state.playing === playing) return
    state.playing = playing
    if (visit) visit.transitions++
    trace(`native ${playing ? 'plays' : 'pauses'}`)
    changeState(playing ? 'playing' : 'paused', undefined)
  }
  const held = <A extends unknown[], R>(mock: jest.Mock<Promise<R>, A>, own?: (...args: A) => Promise<R>) => {
    const real = own ?? mock.getMockImplementation()!
    mock.mockImplementation((...args: A) =>
      hold(async () => {
        trace(`native ${mock.getMockName()}`)
        const [before, playing] = [trackOn(), state.playing]
        const result = await real(...args)
        const now = state.playing
        state.playing = playing
        on(before)
        sound(now)
        return result
      }, native),
    )
  }
  for (const [name, mock] of Object.entries({ ...lists, ...player })) if (typeof mock === 'function' && 'mockName' in mock) (mock as jest.Mock).mockName(name)
  for (const mock of [lists.createPlaylist, lists.deletePlaylist, lists.addTracksToPlaylist, lists.removeTracksFromPlaylist, lists.reorderTrackInPlaylist, lists.loadPlaylist, player.skipToIndex, player.skipToNext, player.skipToPrevious, player.play, player.pause, player.updateTracks] as jest.Mock[]) held(mock)
  const seek = player.seek.getMockImplementation()!
  held(player.seek as unknown as jest.Mock<Promise<void>, [number]>, async (seconds: number) => {
    await seek(seconds)
    position = Math.floor(seconds)
    count('seeks')
    // The library reports where a seek landed as it lands.
    if (trackOn()) progress(position, length(itemOf(trackOn()!.url)), true)
  })
  held(player.setRepeatMode as unknown as jest.Mock<Promise<void>, [string]>, async (mode: string) => void (repeat = mode))
  // One second of music: the clock moves, and at the end the song repeats, the next one starts, or the queue ends.
  const second = () => {
    const track = trackOn()
    if (!state.playing || !track) return
    const duration = length(itemOf(track.url))
    position++
    if (visit) visit.seconds++
    if (position < duration) return void progress(position, duration, false)
    count('songs ended')
    if (repeat === 'track') {
      count('repeats')
      position = 0
      visitOn(true)
      return void progress(0, duration, false)
    }
    if (repeat === 'Playlist' && state.index === order().length - 1) {
      const before = trackOn()
      state.index = 0
      if (trackOn() !== before) return on(before)
      // Repeat all with one song: it starts again.
      position = 0
      visitOn(true)
      return void progress(0, duration, false)
    }
    fake.end()
    if (!state.playing) visit = null
  }
  const time = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      jest.advanceTimersByTime(1000)
      second()
    }
  }

  // Constellarr and Jellyfin: two connections, whose tokens expire and whose servers may put a page in front of Jellyfin.
  let issued = 0
  const grants = new Map<string, Grant>()
  const verified = new Set<string>()
  const handed = new Set<string>()
  const reports: { event: string; token: string; item: string; session?: string }[] = []
  const connections: Connection[] = ['a', 'b'].map((name) => ({ name, origin: `https://${name}.example`, user: `${name}-user`, token: null, expired: new Set(), page: 'jellyfin' }))
  const issue = (connection: Connection, account: Account) => {
    if (!connection.token || connection.expired.has(connection.token)) connection.token = `${connection.name}-t${++issued}`
    grants.set(connection.token, { connection, user: connection.user, account })
    return { serverURL: connection.origin, userId: connection.user, accessToken: connection.token }
  }
  const live = (token: string) => grants.get(token) !== undefined && !grants.get(token)!.account.signal.aborted
  // Whether a full batch of songs was asked for, so the next request for songs is a second batch.
  let big = false
  const fetcher = jest.fn((url: string, init?: RequestInit) => {
    const address = new URL(url)
    const token = /Token="([^"]+)"/.exec(String((init?.headers as Record<string, string>).Authorization))?.[1] ?? ''
    const grant = grants.get(token)
    if (grant?.connection.origin !== address.origin) problem('sent a token to a server it was not given for')
    const report = address.pathname.startsWith('/Sessions/Playing')
    if (!report && !live(token)) problem(`asked Jellyfin ${address.pathname} for an account that has ended`)
    const ids = address.pathname === '/Items' ? address.searchParams.get('ids')!.split(',') : []
    if (ids.length === 100) big = true
    else if (big && ids.length > 0 && ids.every((id) => id.startsWith('i'))) {
      big = false
      count('second loudness batches')
    }
    if (report) {
      const body = JSON.parse(String(init?.body))
      reports.push({ event: address.pathname, token, item: body.ItemId, session: body.PlaySessionId })
      trace(`report ${address.pathname} ${body.ItemId} ${body.PlaySessionId ?? ''}`)
    }
    const connection = connections.find((c) => c.origin === address.origin)
    if (!report) trace(`fetch ${address.origin}${address.pathname} as ${token}`)
    return hold(() => {
      if (init?.signal?.aborted) throw new Error('aborted')
      if (!connection) throw new Error('No such server.')
      if (connection.page === 'redirect') return new Response(null, { status: 302, headers: { Location: 'https://login.example/' } })
      if (connection.page === 'login') return new Response('<html>Sign in</html>', { status: 200 })
      if (connection.page === 'forbidden') return new Response(null, { status: 403 })
      if (connection.expired.has(token) || token !== connection.token) return new Response(null, { status: 401 })
      if (address.pathname === '/Users/Me') {
        verified.add(token)
        return new Response(JSON.stringify({ Id: connection.user }))
      }
      if (address.pathname === '/Items') {
        const ids = address.searchParams.get('ids')!.split(',')
        return new Response(JSON.stringify({ Items: ids.map((Id) => ({ Id, AlbumId: Id.startsWith('i') ? `al${Number(Id.slice(1)) >> 2}` : undefined, NormalizationGain: -6 })) }))
      }
      return new Response(null, { status: 204 })
    }, loose)
  })
  const make = (connection: Connection) => () => {
    let account: Account | null = null
    account = createAccount(
      (signal) =>
        hold(() => {
          if (signal.aborted) throw new Error('aborted')
          trace(`sign-in on ${connection.name}`)
          return issue(connection, account!)
        }, loose),
      () => hold(() => !chance(0.05) || (count('refused sign-ins'), false), loose),
      fetcher as unknown as typeof fetch,
    )
    return account
  }

  // Every address the engine gets: a sign-in Jellyfin answered, for the server and the account it was given for.
  const audit = (sources: string[]) => {
    for (const source of sources) {
      const token = tokenOf(source)
      if (!verified.has(token)) problem('handed the engine an address for a sign-in Jellyfin never answered')
      if (grants.get(token)?.connection.origin !== new URL(source).origin) problem('handed the engine an address on a server its token was not given for')
      if (!live(token)) problem('handed the engine an address for an account that has ended')
    }
  }
  const hand = (sources: string[]) => (audit(sources), sources.forEach((source) => handed.add(tokenOf(source))))
  // Starts the engine has been asked for and not finished: the adapter does not let a pause of the system take them back.
  let starting = 0
  const starts = (work: Promise<void>) => (starting++, work.finally(() => starting--))
  // A refused engine call leaves the engine as it was, or says the engine lost its queue.
  let refuseEngine = false
  const refusing =
    <A extends unknown[]>(name: string, work: (...args: A) => Promise<void>) =>
    (...args: A) => {
      if (!refuseEngine) return work(...args)
      refuseEngine = false
      count('refused engine calls')
      trace(`engine.${name} refused`)
      return Promise.reject(chance(0.3) ? new QueueLostError() : new Error('The engine refused.'))
    }
  const engine: MusicEngine = {
    ...musicEngine,
    ...Object.fromEntries((['remove', 'arrange', 'skipTo', 'next', 'previous', 'seek', 'setRepeat'] as const).map((name) => [name, refusing(name, musicEngine[name] as (...args: unknown[]) => Promise<void>)])),
    clear: () => (trace('engine.clear'), musicEngine.clear()),
    load: (tracks: MusicTrack[], options) => (hand(tracks.map((t) => t.source)), trace(`engine.load ${tracks.length > 10 ? tracks.length : tracks.map((t) => keyOf(t.id)).join()}`), starts(musicEngine.load(tracks, options))),
    play: () => starts(refusing('play', musicEngine.play)()),
    insert: refusing('insert', (tracks: MusicTrack[], index: number) => (hand(tracks.map((t) => t.source)), trace('engine.insert'), musicEngine.insert(tracks, index))),
    replaceSources: (sources) => {
      if (Object.values(sources).some((source) => !handed.has(tokenOf(source)))) count('renewals')
      hand(Object.values(sources))
      trace('engine.replaceSources')
      return musicEngine.replaceSources(sources)
    },
  }

  // Engine calls not answered yet: until they are, the engine may not hold what the app shows.
  let busy = 0
  for (const [name, method] of Object.entries(engine))
    if (name !== 'subscribe') Object.assign(engine, { [name]: (...args: unknown[]) => (busy++, (method as (...a: unknown[]) => Promise<void>)(...args).finally(() => busy--)) })
  const queue = createMusicQueue({ engine, random, fetcher: fetcher as unknown as typeof fetch })
  snapshot = queue.getSnapshot
  const stop = queue.start()

  // What the person asked for, kept apart from the app: whom music plays for, the entries in order, the order shuffle returns to,
  // presses still on their way with their songs, and whether they asked for silence.
  const model = { connection: connections[0] as Connection | null, queue: [] as string[], unshuffled: null as string[] | null | undefined, presses: [] as string[][], quiet: true }
  // What a press that failed told the person, as the start screen shows it.
  let told = ''
  const keysOf = (ids: string[], shown: { id: string; key: string }[]) => ids.map((id) => shown.find((e) => e.id === id)?.key ?? '?')
  // The app's queue may only be what the person has, or the songs of their latest press; anything else is a problem.
  let heard = 0
  // Whether the engine refused something since the person last asked for silence, which may leave music playing.
  let excused = false
  const seen = new Set<string>()
  const judge = () => {
    const { queue: shown, current, notice } = queue.getSnapshot()
    // A notice the model has not seen yet, which may explain a change it did not ask for.
    const fresh = notice && notice.id !== heard ? notice.message : ''
    if (notice) heard = notice.id
    if (/stopped answering/.test(fresh)) count('queues lost')
    // What the library still plays once the queue is gone, lost, cleared or signed out, is not the queue's to report.
    if (visit && shown.length === 0) visit.lost = true
    if (/did not respond/.test(fresh)) excused = true
    const ids = shown.map((e) => e.id)
    const keys = shown.map((e) => e.key)
    if (current && !ids.includes(current.id)) problem('the app marks a song that is not queued')
    const familiar = ids.every((id) => seen.has(id))
    ids.forEach((id) => seen.add(id))
    if (ids.join() === model.queue.join()) return
    const unknown = ids.every((id) => !model.queue.includes(id))
    const latest = model.presses.at(-1)
    // A press starts with its songs, in order or, shuffled, the same songs; songs added to it meanwhile join them.
    const contains = (all: string[], part: string[]) => part.every((key) => part.filter((k) => k === key).length <= all.filter((k) => k === key).length)
    if (latest && unknown && contains(keys, latest)) {
      model.queue = ids
      // Shuffled from the start, the order to return to is the press's, which the model cannot name entry by entry.
      model.unshuffled = queue.getSnapshot().shuffle ? undefined : null
      model.presses = []
      return
    }
    if (ids.length === 0 && /cleared|account changed|did not start/.test(`${fresh} ${told}`)) {
      model.queue = []
      model.unshuffled = null
      told = ''
      return
    }
    // A change the engine refused is undone, which may also bring back a song the person removed meanwhile.
    if (/as it was/.test(fresh) && familiar) {
      model.queue = ids
      if (model.unshuffled) model.unshuffled = model.unshuffled.filter((id) => ids.includes(id))
      if (!queue.getSnapshot().shuffle) model.unshuffled = null
      return
    }
    // Songs added to a queue that was playing appear once their sign-in comes back, around the songs the person has.
    const kept = ids.filter((id) => model.queue.includes(id))
    if (kept.length === model.queue.length && kept.join() === model.queue.join()) {
      model.queue = ids
      return
    }
    problem(`the app shows [${keys.join()}] where the person has [${keysOf(model.queue, shown).join()}]${tracing ? ` (notice ${notice?.message}, told ${told})` : ''}`)
    model.queue = ids
  }
  // At rest: the engine holds the app's queue, plays only when wanted, and only for the person signed in.
  const atRest = () => {
    if (native.length > 0 || busy > 0) return
    const snapshot = queue.getSnapshot()
    const ids = order().map(keyOf)
    if (ids.join() !== snapshot.queue.map((e) => e.id).join()) problem(`the app shows ${snapshot.queue.length} songs, the engine holds ${ids.length}`)
    else if (ids.length > 0 && trackOn() && keyOf(trackOn()!.id) !== snapshot.current?.id) problem(`the app and the engine are on different songs${tracing ? ` (engine ${ids.join()} at ${state.index}, app on ${snapshot.current?.id})` : ''}`)
    if (state.playing && ids.length === 0) problem('plays with nothing queued')
    // A pause the engine refused leaves music playing, and says so.
    if (state.playing && model.quiet && !excused) problem('plays after the person asked for silence')
    for (const track of state.playlists.get(state.loaded ?? '') ?? [])
      if (!live(tokenOf(track.url)) || grants.get(tokenOf(track.url))?.connection !== model.connection) problem('the engine holds an address for someone who is not signed in')
    // Saved playlists carry tokens; an empty one left by a refused deletion holds none.
    if ([...state.playlists].some(([id, tracks]) => id !== state.loaded && tracks.length > 0)) problem('left a playlist with addresses natively')
  }

  let connection: Connection | null = connections[0]
  void queue.connect(make(connection))
  const songs = (many = chance(0.04)) => {
    if (many) return catalogue.slice(8)
    const begin = Math.floor(random() * library.length)
    return library.slice(begin, begin + 1 + Math.floor(random() * 5))
  }
  // A press that fails says why and leaves nothing on its way.
  const refused = (error: Error) => (trace(`press refused: ${error.message}`), (model.presses = []), void (told = error.message))
  let pressed = 0
  const press = (chosen: Song[], how: { lookup?: boolean; index?: number; shuffle?: boolean; leave?: boolean } = {}) => {
    const page = new AbortController()
    const keys = chosen.map((s) => s.key)
    const number = ++pressed
    trace(`press ${number} [${keys.length > 10 ? `${keys.length} songs` : keys.join()}]`)
    model.presses.push(keys)
    model.quiet = false
    const failing = how.lookup && chance(0.1)
    const started = queue.actions
      .play(how.lookup ? () => hold(() => (failing ? Promise.reject(new Error('The lookup failed.')) : chosen), loose) : chosen, { index: how.index, shuffle: how.shuffle, signal: page.signal })
      .then(() => trace(`press ${number} done`), (error: Error) => (trace(`press ${number}`), refused(error)))
    // Closing the password step or leaving the page ends the press.
    if (how.leave) soon.push(() => (page.abort(), (model.presses = model.presses.filter((p) => p !== keys))))
    return started
  }
  const presses: Record<string, () => unknown> = {
    play: () => press(songs(), { lookup: true, shuffle: chance(0.3) }),
    tap: () => {
      const chosen = songs(false)
      return press(chosen, { index: Math.floor(random() * chosen.length) })
    },
    leave: () => press(songs(false), { lookup: true, leave: true }),
    next: () => queue.actions.next(),
    previous: () => queue.actions.previous(),
    playNext: () => {
      const chosen = songs(false)
      // With nothing queued and no press on its way, adding starts the music, and its refusal is a press's.
      const starts = queue.getSnapshot().queue.length === 0 && model.presses.length === 0
      if (starts) {
        model.quiet = false
        model.presses.push(chosen.map((s) => s.key))
      }
      return queue.actions.playNext(chosen).catch((error: Error) => (starts ? refused(error) : void (told = error.message)))
    },
    addToQueue: () => {
      const chosen = songs(false)
      // With nothing queued and no press on its way, adding starts the music, and its refusal is a press's.
      const starts = queue.getSnapshot().queue.length === 0 && model.presses.length === 0
      if (starts) {
        model.quiet = false
        model.presses.push(chosen.map((s) => s.key))
      }
      return queue.actions.addToQueue(chosen).catch((error: Error) => (starts ? refused(error) : void (told = error.message)))
    },
    remove: () => {
      const entry = pick(queue.getSnapshot().queue)
      if (!entry) return
      model.queue = model.queue.filter((id) => id !== entry.id)
      if (model.unshuffled) model.unshuffled = model.unshuffled.filter((id) => id !== entry.id)
      // Taking out the last song clears the queue, which also ends a press on its way.
      if (model.queue.length === 0) {
        model.quiet = true
        model.presses = []
      }
      return queue.actions.remove(entry.id)
    },
    move: () => {
      const shown = queue.getSnapshot().queue
      if (shown.length < 2) return
      const [from, to] = [Math.floor(random() * shown.length), Math.floor(random() * shown.length)]
      const ids = shown.map((e) => e.id)
      ids.splice(to, 0, ...ids.splice(from, 1))
      model.queue = ids
      return queue.actions.move(from, to)
    },
    shuffle: () => {
      const { queue: shown, index, shuffle } = queue.getSnapshot()
      const before = shown.map((e) => e.id)
      const result = queue.actions.setShuffle(!shuffle)
      const after = queue.getSnapshot().queue.map((e) => e.id)
      if (!shuffle) {
        // On: the songs up to the one playing stay where they are, the rest are the same songs in any order.
        if (after.slice(0, index + 1).join() !== before.slice(0, index + 1).join() || [...after].sort().join() !== [...before].sort().join()) problem('shuffling moved the song playing or changed the songs')
        model.unshuffled = before
      } else if ([...after].sort().join() !== [...before].sort().join()) problem('shuffle off changed the songs')
      // Off: the order from before shuffling, with songs added meanwhile wherever they were asked for.
      else if (model.unshuffled && after.filter((id) => model.unshuffled!.includes(id)).join() !== model.unshuffled.filter((id) => after.includes(id)).join()) problem(`shuffle off did not bring back the order${tracing ? ` ([${keysOf(after, queue.getSnapshot().queue)}] for [${keysOf(model.unshuffled, queue.getSnapshot().queue)}])` : ''}`)
      else model.unshuffled = null
      model.queue = after
      return result
    },
    repeat: () => queue.actions.setRepeat(pick(['off', 'all', 'one'] as const)),
    seek: () => queue.getSnapshot().current && queue.actions.seek(Math.floor(random() * 15)),
    row: () => {
      const entry = pick(queue.getSnapshot().queue)
      if (!entry) return
      model.quiet = false
      return queue.actions.skipTo(entry.id)
    },
    toggle: () => {
      const { state: now, queue: queued } = queue.getSnapshot()
      if (queued.length === 0) return
      model.quiet = now === 'playing' || now === 'buffering'
      return queue.actions.toggle()
    },
    pause: () => ((model.quiet = true), (model.presses = []), queue.actions.pause()),
    film: () => ((model.quiet = true), (model.presses = []), queue.actions.pause()),
    pauseDuringStart: () => {
      void press(songs(false), { lookup: true })
      model.quiet = true
      model.presses = []
      return queue.actions.pause()
    },
    // Headphones unplugged, the lock screen, a call: the player pauses by itself.
    nativePause: () => {
      if (!state.playing) return
      count('native pauses')
      // A press still on its way is a wish made before it, which the queue keeps.
      if (starting === 0 && model.presses.length === 0) model.quiet = true
      sound(false)
    },
    clear: () => {
      model.quiet = true
      model.queue = []
      model.unshuffled = null
      model.presses = []
      return queue.actions.clear()
    },
    signOut: () => {
      const out = () => {
        model.quiet = true
        model.queue = []
        model.unshuffled = null
        model.presses = []
        model.connection = connection = null
        void queue.connect(null)
      }
      // Sometimes between two microtasks of whatever is under way.
      if (chance(0.5)) soon.push(...Array.from({ length: Math.floor(random() * 8) }, () => () => undefined), out)
      else out()
    },
    switchAccount: () => {
      model.quiet = true
      model.queue = []
      model.unshuffled = null
      model.presses = []
      connection = connections.find((c) => c !== connection) ?? connections[0]
      model.connection = connection
      count('account changes')
      return queue.connect(make(connection))
    },
    relink: () => {
      if (!connection) return
      connection.user = `${connection.name}-user${++issued}`
      connection.token = null
      count('account changes')
    },
    expire: () => connection?.token && connection.expired.add(connection.token),
    page: () => connection && (connection.page = connection.page === 'jellyfin' ? pick(['redirect', 'login', 'forbidden'] as const) : 'jellyfin'),
    refuse: () => void (chance(0.5) ? (refuseNext = true) : (refuseEngine = true)),
    fails: () => {
      // Only a song under way fails; one that has ended is over.
      const track = trackOn()
      if (!track || !visit) return
      visit.failed = true
      fake.fail()
      if (trackOn() === track) visit = null
    },
    // Native calls answer within the engine's deadline unless MUSIC_SLOW lets time pass while they are held.
    time: async () => {
      while (!process.env.MUSIC_SLOW && native.length > 0) {
        native.shift()!()
        await drain(soon)
        judge()
      }
      time(1 + Math.floor(random() * (process.env.MUSIC_SLOW ? 25 : 9)))
    },
  }
  const weights: [string, number][] = [
    ['release', 40], ['play', 6], ['tap', 4], ['leave', 1], ['next', 2], ['previous', 1], ['playNext', 3], ['addToQueue', 3], ['remove', 2], ['move', 2], ['shuffle', 2],
    ['repeat', 1], ['seek', 2], ['row', 2], ['toggle', 3], ['pause', 2], ['film', 1], ['pauseDuringStart', 1], ['nativePause', 2], ['clear', 1], ['signOut', 1],
    ['switchAccount', 1], ['relink', 1], ['expire', 2], ['page', 1], ['refuse', 1], ['fails', 3], ['time', 8],
  ]
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
  const choose = () => {
    let roll = random() * total
    for (const [name, weight] of weights) if ((roll -= weight) < 0) return name
    return 'release'
  }
  const step = async (name: string) => {
    log.push(name)
    if (['pause', 'film', 'toggle', 'pauseDuringStart', 'nativePause', 'clear'].includes(name)) excused = false
    if (name === 'release') release()
    else if (name === 'time') await presses.time()
    else void Promise.resolve(presses[name]()).catch(() => undefined)
    await drain(soon)
    const { queue: shown, current, state: now, notice } = queue.getSnapshot()
    trace(`app [${shown.map((e) => e.key).join()}] on ${current?.key ?? '-'} ${now}${notice ? ` "${notice.message}"` : ''}; person [${model.queue.map((id) => shown.find((e) => e.id === id)?.key ?? id).join()}]${model.quiet ? ' quiet' : ''}${model.unshuffled ? ` unshuffled [${model.unshuffled.map((id) => shown.find((e) => e.id === id)?.key ?? id).join()}]` : model.unshuffled === undefined ? ' unshuffled ?' : ''}`)
    judge()
    atRest()
  }
  // Releases everything and lets music play on, a second at a time, until nothing is held and nothing plays.
  const settle = async () => {
    for (let round = 0, quietly = 0; round < 800 && quietly < 25; round++) {
      while (release()) {
        await drain(soon)
        judge()
      }
      time(1)
      // Music on repeat plays until the person pauses it, again if the pause was refused.
      if (round >= 300 && round % 50 === 0 && state.playing) void ((model.quiet = true), (model.presses = []), queue.actions.pause())
      await drain(soon)
      judge()
      quietly = native.length === 0 && loose.length === 0 && !state.playing ? quietly + 1 : 0
    }
    if (native.length > 0 || loose.length > 0) problem('never settled')
  }

  // Some runs begin with music playing.
  if (chance(0.5)) {
    void press(songs(false))
    for (let i = 0; i < 80 && !state.playing; i++) {
      release()
      await drain(soon)
      judge()
    }
  }
  for (let i = 0; i < steps; i++) await step(choose())
  await settle()
  atRest()

  // Signed out, every start has its stop, every listen long enough counted, and every conversion that played its end.
  model.queue = []
  model.presses = []
  model.connection = null
  void queue.connect(null)
  await settle()
  const counted = new Map<string, number>()
  // The song each account has a start open for; a renewed sign-in stops it under its new token.
  const open = new Map<Account | undefined, string>()
  for (const { event, token, item } of reports) {
    const account = grants.get(token)?.account
    if (event === '/Sessions/Playing') {
      counted.set(item, (counted.get(item) ?? 0) + 1)
      count('counted listens')
      if (open.has(account)) problem('started a second song before stopping the first')
      open.set(account, item)
      if (!visits.some((v) => v.item === item && grants.get(tokenOf(v.address))?.account === account)) problem('counted a play under another account than the one it played for')
    }
    if (event === '/Sessions/Playing/Stopped' && open.get(account) === item) open.delete(account)
  }
  if (open.size > 0) problem('a start without a stop')
  // Listens of one entry joined by failures may count once or each on its own; a listen long enough counts, a short one never.
  // A listen goes on across a failure and the return to the song, and across a new address for the song playing.
  const chains = new Map<string, Visit[][]>()
  visits.forEach((v, i) => {
    const list = chains.get(v.entry) ?? []
    const last = list.at(-1)
    if (last && (last.at(-1)!.failed || (!v.fresh && last.at(-1) === visits[i - 1]))) last.push(v)
    else list.push([v])
    chains.set(v.entry, list)
  })
  const least = new Map<string, number>()
  const most = new Map<string, number>()
  for (const list of chains.values())
    for (const chain of list) {
      const item = chain[0].item
      const need = threshold(item)
      least.set(item, (least.get(item) ?? 0) + (!chain.some((v) => v.lost) && chain.some((v) => v.seconds - v.transitions >= need + 3) ? 1 : 0))
      most.set(item, (most.get(item) ?? 0) + Math.max(chain.filter((v) => v.seconds >= need - 1).length, chain.reduce((sum, v) => sum + v.seconds, 0) >= need - 1 ? 1 : 0))
    }
  for (const item of new Set([...least.keys(), ...counted.keys()])) {
    const n = counted.get(item) ?? 0
    if (n < (least.get(item) ?? 0)) problem(`a listen long enough to count was not counted${tracing ? ` (${item}: ${n} of at least ${least.get(item)}; ${JSON.stringify(visits.filter((v) => v.item === item).map(({ address, ...v }) => ({ ...v, token: tokenOf(address) })))})` : ''}`)
    if (n > (most.get(item) ?? 0)) problem(`counted more plays than were listened to${tracing ? ` (${item}: ${n} of at most ${most.get(item) ?? 0}; ${JSON.stringify(visits.filter((v) => v.item === item).map(({ address, ...v }) => ({ ...v, token: tokenOf(address) })))})` : ''}`)
  }
  const ended = new Set(reports.filter((r) => r.event === '/Sessions/Playing/Stopped').map((r) => r.session))
  for (const session of ended) if (session) count('conversions closed')
  for (const v of visits) {
    const session = new URL(v.address).searchParams.get('playSessionId')
    if (session && v.seconds > 0 && !v.lost && !ended.has(session)) problem(`a conversion that played was never ended${tracing ? ` (${session})` : ''}`)
  }
  if (state.playing) problem('plays after signing out')
  if ([...state.playlists.values()].some((tracks) => tracks.length > 0)) problem('left a playlist with addresses after signing out')
  stop()
  return { problems: [...new Set(problems)], log }
}

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

it(`keeps the app, the engine, Jellyfin and the person's wishes consistent over ${runs} random interleavings`, async () => {
  const found = new Map<string, number[]>()
  const counts = new Map<Outcome, number>()
  // Runs carry the adapter's module state from one to the next, so MUSIC_SEED replays every run up to it and traces that one.
  const only = Number(process.env.MUSIC_SEED ?? 0)
  for (let seed = 1; seed <= (only || runs); seed++) {
    const { problems, log } = await scenario(seed, seed === only, counts)
    if (only && seed !== only) continue
    for (const text of problems) {
      const kind = text.split(' (')[0].replace(/\[[^\]]*\]/g, '[…]').replace(/\d+/g, 'N')
      if (!found.has(kind)) console.log(`seed ${seed}: ${text}\n  steps: ${log.join(only ? '\n' : ' ')}`)
      found.set(kind, [...(found.get(kind) ?? []), seed])
    }
  }
  console.log(`outcomes over ${only || runs} runs: ${outcomes.map((o) => `${o} ${counts.get(o) ?? 0}`).join(', ')}`)
  expect(Object.fromEntries([...found].map(([kind, seeds]) => [kind, `${seeds.length} runs, first seed ${seeds[0]}`]))).toEqual({})
  if (!only) expect(outcomes.filter((o) => !counts.get(o))).toEqual([])
}, Number(process.env.MUSIC_SEED || runs) * 50 + 60_000)
