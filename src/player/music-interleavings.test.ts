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
// Songs added to a queue or to a press on its way. passed: a press left them to the queue, so only a notice tells of a failure;
// excused: a notice may have, or the same songs added twice hide which of them came.
type Addition = { keys: string[]; where: 'next' | 'end'; passed?: boolean; excused?: boolean }
// alone: songs left by a press that ended, which became one of their own.
type Press = { keys: string[]; index?: number; shuffle: boolean; added: Addition[]; alone?: boolean }

const outcomes = ['counted listens', 'conversions closed', 'renewals', 'native pauses', 'native pauses in silence', 'refused native calls', 'refused engine calls', 'queues lost', 'account changes', 'refused sign-ins', 'second loudness batches', 'repeats', 'seeks', 'songs ended', 'additions', 'additions to a press', 'pages closed'] as const
type Outcome = (typeof outcomes)[number]

async function scenario(seed: number, tracing: boolean, counts: Map<Outcome, number>) {
  const random = generator(seed)
  const chance = (p: number) => random() < p
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
  const count = (outcome: Outcome) => counts.set(outcome, (counts.get(outcome) ?? 0) + 1)
  const log: string[] = []
  const seeks = new Set<number>()
  const progress: typeof progressed = (position, duration, sought) => {
    trace(`progress ${position}/${duration}${sought ? ' sought' : ''}`)
    seeks.add(position)
    progressed(position, duration, sought)
  }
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
  // What a refusal may cost: the queue only when a load or clear refuses with none after it, or a change is left half done.
  let mayLose = false
  let replacements = 0
  let arranging = 0
  let moved = 0
  const harmless = ['updateTracks', 'skipToIndex', 'skipToNext', 'skipToPrevious', 'play', 'pause', 'seek', 'setRepeatMode']
  const refuse = (call: string) => {
    if (call === 'deletePlaylist' || !(refuseNext || chance(0.02))) return false
    refuseNext = false
    if (replacements === 1 || (replacements === 0 && !(harmless.includes(call) || (call === 'reorderTrackInPlaylist' && moved === 0)))) mayLose = true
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
    changeState(playing ? 'playing' : 'paused')
  }
  // Plays the library has been asked for and not done yet.
  let asked = 0
  const held = <A extends unknown[], R>(mock: jest.Mock<Promise<R>, A>, own?: (...args: A) => Promise<R>) => {
    const real = own ?? mock.getMockImplementation()!
    const asks = mock.getMockName() === 'play'
    mock.mockImplementation((...args: A) => {
      if (asks) asked++
      return hold(async () => {
        trace(`native ${mock.getMockName()}`)
        if (asks) asked--
        const [before, playing] = [trackOn(), state.playing]
        const result = await real(...args)
        if (mock.getMockName() === 'reorderTrackInPlaylist') moved++
        const now = state.playing
        state.playing = playing
        on(before)
        sound(now)
        return result
      }, native)
    })
  }
  for (const [name, mock] of Object.entries({ ...lists, ...player })) if (typeof mock === 'function' && 'mockName' in mock) (mock as jest.Mock).mockName(name)
  for (const mock of [lists.createPlaylist, lists.deletePlaylist, lists.addTracksToPlaylist, lists.removeTracksFromPlaylist, lists.reorderTrackInPlaylist, lists.loadPlaylist, player.skipToIndex, player.skipToNext, player.skipToPrevious, player.play, player.pause, player.updateTracks] as jest.Mock[]) held(mock)
  const seek = player.seek.getMockImplementation()!
  held(player.seek as unknown as jest.Mock<Promise<void>, [number]>, async (seconds: number) => {
    await seek(seconds)
    if (!seeks.has(seconds)) problem('sought where nobody asked')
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
  const replaces = (work: Promise<void>) => (replacements++, work.finally(() => replacements--))
  // A refused engine call leaves the engine as it was, or says the engine lost its queue.
  let refuseEngine = false
  const refusing =
    <A extends unknown[]>(name: string, work: (...args: A) => Promise<void>) =>
    (...args: A) => {
      if (!refuseEngine) return work(...args)
      refuseEngine = false
      count('refused engine calls')
      trace(`engine.${name} refused`)
      if (chance(0.7)) return Promise.reject(new Error('The engine refused.'))
      mayLose = true
      return Promise.reject(new QueueLostError())
    }
  const engine: MusicEngine = {
    ...musicEngine,
    ...Object.fromEntries((['remove', 'skipTo', 'next', 'previous', 'setRepeat'] as const).map((name) => [name, refusing(name, musicEngine[name] as (...args: unknown[]) => Promise<void>)])),
    clear: () => (trace('engine.clear'), replaces(musicEngine.clear())),
    load: (tracks: MusicTrack[], options) => (hand(tracks.map((t) => t.source)), trace(`engine.load ${tracks.length > 10 ? tracks.length : tracks.map((t) => keyOf(t.id)).join()}`), replaces(musicEngine.load(tracks, options))),
    play: refusing('play', musicEngine.play),
    arrange: refusing('arrange', (ids: string[]) => {
      arranging++
      return musicEngine.arrange(ids).finally(() => --arranging === 0 && (moved = 0))
    }),
    // Where the person asked to be, or where a song that failed had got to.
    seek: refusing('seek', (seconds: number) => {
      if (!seeks.has(seconds)) problem('sought where nobody asked')
      return musicEngine.seek(seconds)
    }),
    insert: (tracks: MusicTrack[], index: number) => {
      landed(tracks.map((t) => t.id), index)
      return refusing('insert', () => (hand(tracks.map((t) => t.source)), trace('engine.insert'), musicEngine.insert(tracks, index)))()
    },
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
  // Every notice, also one another replaced before anyone looked.
  const notices: string[] = []
  let heard = 0
  queue.subscribe(() => {
    const { notice } = queue.getSnapshot()
    if (!notice || notice.id === heard) return
    heard = notice.id
    notices.push(notice.message)
    trace(`notice ${notice.message}`)
  })

  // What the person asked for, kept apart from the app: whom music plays for, the entries in order, the order shuffle returns to,
  // the press on its way, songs added and not there yet, and whether they asked for silence.
  const model = { connection: connections[0] as Connection | null, queue: [] as string[], unshuffled: null as string[] | null | undefined, press: null as Press | null, adding: [] as Addition[], quiet: true }
  // What a press that failed told the person, as the start screen shows it.
  let told = ''
  const keysOf = (ids: string[], shown: { id: string; key: string }[]) => ids.map((id) => shown.find((e) => e.id === id)?.key ?? '?')
  // Whether the engine refused something since the person last asked for silence, which may leave music playing.
  let excused = false
  const seen = new Set<string>()
  // The press on its way is over. What was added to it goes to the queue; with none, it is a press of its own when the first
  // ended by itself, and nothing when the person moved on or asked for silence.
  const drop = (itself: boolean) => {
    const ended = model.press
    model.press = null
    if (!ended) return
    if (model.queue.length > 0) return void model.adding.push(...ended.added.map((addition) => ({ ...addition, passed: true })))
    const [first, ...rest] = itself ? ended.added : []
    if (first) model.press = { keys: first.keys, shuffle: queue.getSnapshot().shuffle, added: rest, alone: true }
  }
  const endPress = (itself = false, which = model.press) => {
    judge()
    if (model.press === which) drop(itself)
  }
  const silence = () => (endPress(), void (model.quiet = true))
  const gone = () => ((model.queue = []), (model.unshuffled = null), (model.adding = []))
  const leave = () => (gone(), (model.press = null), void (model.quiet = true))
  // Deadlines that pass together leave open whether a press ended before the queue it left its songs to did.
  const unsure = (press: Press) => press.alone && process.env.MUSIC_SLOW
  // Whether the app shows the press's songs with those added to it in the places asked for, on the song asked for.
  const asPressed = ({ keys, index, shuffle, added }: Press, shown: string[], on: number) => {
    const [next, end] = [added.filter((a) => a.where === 'next').reverse(), added.filter((a) => a.where === 'end')].map((list) => list.flatMap((a) => a.keys))
    const at = shuffle ? 0 : (index ?? 0)
    if (on !== at) return false
    if (!shuffle) return shown.join() === [...keys.slice(0, at + 1), ...next, ...keys.slice(at + 1), ...end].join()
    const rest = shown.slice(1 + next.length, shown.length - end.length)
    if (shown.join() !== [shown[0], ...next, ...rest, ...end].join() || (index !== undefined && shown[0] !== keys[index])) return false
    return [shown[0], ...rest].sort().join() === [...keys].sort().join()
  }
  // The app's queue may only be what the person has, or the songs of their press; anything else is a problem. Songs landing
  // this moment are judged on their own.
  const judge = (landing: string[] = []) => {
    const { queue: all, current, shuffle } = queue.getSnapshot()
    const shown = all.filter((e) => !landing.includes(e.id))
    // Notices the model has not seen yet, which may explain a change it did not ask for.
    const fresh = notices.splice(0)
    const says = (pattern: RegExp) => fresh.some((message) => pattern.test(message))
    if (says(/stopped answering/)) {
      count('queues lost')
      if (!mayLose && !process.env.MUSIC_SLOW) problem('cleared the queue for a refusal that left it whole')
      mayLose = false
    }
    // What the library still plays once the queue is gone, lost, cleared or signed out, is not the queue's to report, nor what
    // it plays of a queue replaced while a call hung.
    if (visit && (shown.length === 0 || (process.env.MUSIC_SLOW && !shown.some((e) => e.id === visit?.entry)))) visit.lost = true
    if (says(/did not respond/)) excused = true
    const ids = shown.map((e) => e.id)
    const keys = shown.map((e) => e.key)
    if (current && !all.includes(current)) problem('the app marks a song that is not queued')
    const familiar = ids.every((id) => seen.has(id))
    ids.forEach((id) => seen.add(id))
    const settled = () => {
      if (says(/account changed/)) model.press = null
      // Songs a press left behind fail with a notice of their own.
      for (const message of fresh)
        if (!/could not play|in a row|as it was|cleared|account changed|did not respond\. Try/.test(message)) {
          model.adding.forEach((addition) => (addition.excused ||= addition.passed))
          if (model.press?.alone) drop(true)
        }
    }
    if (ids.join() === model.queue.join()) return settled()
    // A press starts with its songs, in order or, shuffled, in any, on the song chosen; songs added to it meanwhile join them.
    if (model.press && ids.length > 0 && ids.every((id) => !model.queue.includes(id))) {
      if (!unsure(model.press) && !asPressed(model.press, keys, current ? ids.indexOf(current.id) : -1)) problem(`a press started otherwise than asked${tracing ? ` (${JSON.stringify(model.press)} as [${keys.join()}] on ${current?.key})` : ''}`)
      gone()
      model.queue = ids
      // Shuffled from the start, the order to return to is the press's, which the model cannot name entry by entry.
      model.unshuffled = shuffle ? undefined : null
      model.press = null
      model.quiet = false
      mayLose = replacements > 0 && mayLose
      return
    }
    if (ids.length === 0 && (says(/cleared|account changed|did not start/) || told.includes('did not start'))) {
      gone()
      told = ''
      return settled()
    }
    // A change the engine refused is undone, which may also bring back a song the person removed meanwhile.
    if (says(/as it was/) && familiar) {
      model.queue = ids
      // Where a song brought back belongs in the order shuffle returns to, the model no longer knows.
      if (model.unshuffled) model.unshuffled = ids.every((id) => model.unshuffled!.includes(id)) ? model.unshuffled.filter((id) => ids.includes(id)) : undefined
      if (!shuffle) model.unshuffled = null
      return settled()
    }
    problem(`the app shows [${keys.join()}] where the person has [${keysOf(model.queue, shown).join()}]${tracing ? ` (notices ${fresh.join()}, told ${told})` : ''}`)
    model.queue = ids
  }
  // Songs added to a queue appear once their sign-in comes back, where they were asked for: after the song it is on, or last.
  const landed = (ids: string[], index: number) => {
    judge(ids)
    // A refused change can leave a queue empty, and the engine takes songs into an empty one only with a press.
    if (model.queue.length === 0) mayLose = true
    const { queue: shown, current } = queue.getSnapshot()
    const keys = keysOf(ids, shown).join()
    const placeOf = ({ where }: Addition, list: string[]) => (where === 'end' ? list.length : list.indexOf(current?.id ?? '') + 1)
    const asked = model.adding.filter((addition) => addition.keys.join() === keys).sort((a, b) => Number(a.excused ?? false) - Number(b.excused ?? false))
    const addition = asked.find((a) => placeOf(a, model.queue) === index) ?? asked[0]
    if (!addition) problem('added songs nobody asked for')
    else if (!addition.excused && placeOf(addition, model.queue) !== index) problem('added songs in another place than asked')
    if (addition) {
      count('additions')
      model.adding = model.adding.filter((a) => a !== addition)
      // Of two additions of the same songs, nobody can tell which one this was.
      asked.forEach((a) => (a.excused ||= asked.length > 1))
      if (model.unshuffled) model.unshuffled.splice(placeOf(addition, model.unshuffled), 0, ...ids)
    }
    model.queue = [...model.queue.slice(0, index), ...ids, ...model.queue.slice(index)]
    ids.forEach((id) => seen.add(id))
  }
  // At rest: the engine holds the app's queue, plays only when wanted, and only for the person signed in.
  const atRest = () => {
    if (native.length > 0 || busy > 0) return
    mayLose = false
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
  let pressed = 0
  // The page of the last press that has one, which may close at any time.
  let page: { press: Press; close: () => void } | null = null
  const closePage = () => {
    if (!page) return
    const { press, close } = page
    page = null
    judge()
    if (model.press === press) count('pages closed')
    close()
    endPress(true, press)
  }
  const press = (chosen: Song[], how: { lookup?: boolean; index?: number; shuffle?: boolean; leave?: boolean; add?: (songs: Song[]) => Promise<void> } = {}) => {
    endPress()
    const life = new AbortController()
    const keys = chosen.map((s) => s.key)
    const number = ++pressed
    trace(`press ${number} [${keys.length > 10 ? `${keys.length} songs` : keys.join()}]`)
    const mine: Press = { keys, index: how.index, shuffle: how.shuffle ?? queue.getSnapshot().shuffle, added: [] }
    model.press = mine
    model.quiet = false
    if (!how.add) page = { press: mine, close: () => life.abort() }
    const [failing, empty] = [how.lookup && chance(0.1), how.lookup && chance(0.1)]
    const starting = how.add?.(chosen) ?? queue.actions.play(how.lookup ? () => hold(() => (failing ? Promise.reject(new Error('The lookup failed.')) : empty ? [] : chosen), loose) : chosen, { index: how.index, shuffle: how.shuffle, signal: life.signal })
    const started = starting.then(
        () => {
          trace(`press ${number} done`)
          judge()
          if (model.press === mine && !empty) problem('a press ended without starting or saying why')
          endPress(true, mine)
        },
        // A press that fails says why.
        (error: Error) => {
          trace(`press ${number} refused: ${error.message}`)
          told = error.message
          endPress(true, mine)
        },
      )
    // Closing the password step or leaving the page ends the press.
    if (how.leave) soon.push(closePage)
    return started
  }
  const add = (where: Addition['where']) => {
    const chosen = songs(false)
    const addition: Addition = { keys: chosen.map((s) => s.key), where }
    const action = where === 'next' ? queue.actions.playNext : queue.actions.addToQueue
    if (model.press) {
      count('additions to a press')
      model.press.added.push(addition)
      return action(chosen)
    }
    // With nothing queued and no press on its way, adding is a press.
    if (model.queue.length === 0) return press(chosen, { add: action })
    model.adding.push(addition)
    return action(chosen).then(
      () => {
        judge()
        if (model.adding.includes(addition) && !addition.excused) problem('songs added never arrived, and nobody was told')
      },
      (error: Error) => {
        told = error.message
        model.adding = model.adding.filter((a) => a !== addition)
      },
    )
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
    playNext: () => add('next'),
    addToQueue: () => add('end'),
    remove: () => {
      const entry = pick(queue.getSnapshot().queue)
      if (!entry) return
      model.queue = model.queue.filter((id) => id !== entry.id)
      if (model.unshuffled) model.unshuffled = model.unshuffled.filter((id) => id !== entry.id)
      if (model.queue.length === 0) {
        gone()
        model.quiet = model.press === null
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
    seek: () => {
      const seconds = Math.floor(random() * 15)
      if (!queue.getSnapshot().current) return
      seeks.add(seconds)
      return queue.actions.seek(seconds)
    },
    row: () => {
      const entry = pick(queue.getSnapshot().queue)
      if (!entry) return
      model.quiet = false
      return queue.actions.skipTo(entry.id)
    },
    toggle: () => {
      const { state: now, queue: queued } = queue.getSnapshot()
      if (queued.length === 0) return
      if (now === 'playing' || now === 'buffering') silence()
      else model.quiet = false
      return queue.actions.toggle()
    },
    pause: () => (silence(), queue.actions.pause()),
    film: () => (silence(), queue.actions.pause()),
    closePage,
    pauseDuringStart: () => {
      void press(songs(false), { lookup: true })
      silence()
      return queue.actions.pause()
    },
    // Headphones unplugged, the lock screen, a call: the player pauses by itself, and says so also when it was not playing.
    nativePause: () => {
      // Nobody can take back a play the library was already asked for, which takes a few milliseconds.
      if (asked > 0) return
      if (state.playing && native.length === 0 && !process.env.MUSIC_SLOW && !['playing', 'buffering'].includes(queue.getSnapshot().state)) problem('plays without the app knowing')
      count(state.playing ? 'native pauses' : 'native pauses in silence')
      silence()
      sound(false)
      changeState(state.ended ? 'stopped' : 'paused', 'user_action')
    },
    clear: () => {
      leave()
      return queue.actions.clear()
    },
    signOut: () => {
      const out = () => {
        leave()
        model.connection = connection = null
        void queue.connect(null)
      }
      // Sometimes between two microtasks of whatever is under way.
      if (chance(0.5)) soon.push(...Array.from({ length: Math.floor(random() * 8) }, () => () => undefined), out)
      else out()
    },
    switchAccount: () => {
      leave()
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
    ['release', 40], ['play', 6], ['tap', 4], ['leave', 1], ['closePage', 2], ['next', 2], ['previous', 1], ['playNext', 3], ['addToQueue', 3], ['remove', 2], ['move', 2], ['shuffle', 2],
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
      if (round >= 300 && round % 50 === 0 && state.playing) void (silence(), queue.actions.pause())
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
  if (model.press && !unsure(model.press)) problem('a press never started')
  if (model.adding.some((addition) => !addition.excused)) problem(`songs added never arrived${tracing ? ` (${JSON.stringify(model.adding)})` : ''}`)

  // Signed out, every start has its stop, every listen long enough counted, and every conversion that played its end.
  leave()
  model.connection = null
  void queue.connect(null)
  await settle()
  const counted = new Map<string, number>()
  // The song each person has a start open for; a renewed sign-in stops it under its new token.
  const open = new Map<string | undefined, string>()
  for (const { event, token, item } of reports) {
    const person = grants.get(token)?.user
    if (event === '/Sessions/Playing') {
      counted.set(item, (counted.get(item) ?? 0) + 1)
      count('counted listens')
      if (open.has(person)) problem('started a second song before stopping the first')
      open.set(person, item)
      if (!visits.some((v) => v.item === item && grants.get(tokenOf(v.address))?.user === person)) problem('counted a play for another person than the one it played for')
    }
    if (event === '/Sessions/Playing/Stopped' && open.get(person) === item) open.delete(person)
  }
  if (open.size > 0) problem('a start without a stop')
  // Listens of one entry joined by failures may count once or each on its own; a listen long enough counts, a short one never.
  // A listen goes on across a failure and the return to the song, however often it was touched without playing in between, and
  // across a new address for the song playing.
  const chains = new Map<string, Visit[][]>()
  visits.forEach((v, i) => {
    const list = chains.get(v.entry) ?? []
    const last = list.at(-1)
    if (last && ([...last].reverse().find((l) => l.seconds > 0 || l.failed)?.failed || (!v.fresh && last.at(-1) === visits[i - 1]))) last.push(v)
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
      // At most, each time the visits since the last count add up to enough.
      let since = 0
      for (const v of chain)
        if ((since += v.seconds) >= need - 1) {
          since = 0
          most.set(item, (most.get(item) ?? 0) + 1)
        }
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
