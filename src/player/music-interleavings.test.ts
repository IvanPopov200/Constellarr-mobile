import { PlayerQueue, TrackPlayer } from 'react-native-nitro-player'

import { createAccount, type Account } from '@/player/account'
import type { MusicEngine, MusicTrack } from '@/player/music-engine'
import { createMusicQueue, type Song } from '@/player/music-queue'
import { fakeNitro } from '@/player/nitro-fake'
import { musicEngine } from '@/player/nitro-music'

// The real queue, reports and engine adapter on a fake native library and a fake Jellyfin, where every held call settles in
// an order a seeded generator picks, mixed with random presses. MUSIC_RUNS runs more; a failure names its seed and steps.

jest.mock('react-native-nitro-player', () => jest.requireActual('react-native-nitro-player/mock'))

const player = jest.mocked(TrackPlayer)
const lists = jest.mocked(PlayerQueue)
const changeTrack = player.onChangeTrack.mock.calls[0][0]
const changeState = player.onPlaybackStateChange.mock.calls[0][0]
const progress = player.onPlaybackProgressChange.mock.calls[0][0]

const runs = Number(process.env.MUSIC_RUNS ?? 1500)
const steps = 40

const generator = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const formats = ['flac', 'mp3', 'wavpack', 'opus']
const library: Song[] = Array.from({ length: 8 }, (_, i) => ({
  key: `k${i}`,
  title: `Song ${i}`,
  artist: 'Artist',
  album: `Album ${i >> 2}`,
  duration: 60,
  cover: null,
  itemId: `i${i}`,
  albumItemId: `al${i >> 2}`,
  format: formats[i % formats.length],
  lossless: i % 4 !== 1,
  albumId: `b${i >> 2}`,
  artistId: 'a',
}))

const keyOf = (nativeId: string) => nativeId.split('~')[0]
const tokenOf = (address: string) => new URL(address).searchParams.get('ApiKey') ?? ''
const drain = async () => {
  for (let i = 0; i < 25; i++) await Promise.resolve()
}

type Connection = { name: string; serverURL: string; userId: string; token: string | null; expired: Set<string>; redirect: boolean }

async function scenario(seed: number, tracing: boolean) {
  const random = generator(seed)
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
  const log: string[] = []
  const problems: string[] = []
  const problem = (text: string) => problems.push(`${text} (after: ${log.slice(-6).join(', ')})`)
  const trace = tracing ? (line: string) => log.push(`  · ${line}`) : () => undefined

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

  // The native side: the shared fake, with every call held and the events the library would send.
  jest.clearAllMocks()
  jest.clearAllTimers()
  const fake = fakeNitro()
  const state = fake.native
  const order = () => (state.loaded && state.playlists.has(state.loaded) ? state.playlists.get(state.loaded)!.map((t) => t.id) : [])
  const on = () => order()[state.index] ?? null
  const trackOn = () => state.playlists.get(state.loaded ?? '')?.[state.index]
  // The addresses the native side played, which started their conversions.
  const played = new Set<string>()
  const sounding = () => state.playing && trackOn() && played.add(trackOn()!.url)
  const clock = new Map<string, number>()
  const after = (before: string | null, playing: boolean) => {
    const now = on()
    sounding()
    if (now !== null && now !== before) {
      trace(`native on ${now}`)
      changeTrack(trackOn()!, undefined)
    }
    if (state.playing !== playing) trace(`native ${state.playing ? 'plays' : 'pauses'}`)
    if (state.playing !== playing) changeState(state.playing ? 'playing' : 'paused', undefined)
  }
  const held = <A extends unknown[], R>(mock: jest.Mock<Promise<R>, A>, own?: (...args: A) => Promise<R>) => {
    const real = own ?? mock.getMockImplementation()!
    mock.mockImplementation((...args: A) =>
      hold(async () => {
        trace(`native ${mock.getMockName()} ${JSON.stringify(args).replace(/"url":"[^"]*"/g, '').slice(0, 80)}`)
        const [before, playing] = [on(), state.playing]
        const result = await real(...args)
        after(before, playing)
        return result
      }, native),
    )
  }
  const move = (by: number) => async () => {
    const next = state.index + by
    if (next >= 0 && next < order().length) state.index = next
  }
  // The library keeps playing the track it is on when its playlist changes around it, and goes on to the next one when that
  // track is removed; the shared fake leaves the index where it was.
  const following =
    <A extends [string, ...unknown[]]>(mock: jest.Mock<Promise<void>, A>) => {
      const real = mock.getMockImplementation()!
      mock.mockImplementation(async (...args: A) => {
        const [was, at] = [on(), state.index]
        await real(...args)
        if (args[0] !== state.loaded || was === null) return
        const now = order().indexOf(was)
        state.index = now !== -1 ? now : Math.min(at, order().length - 1)
      })
    }
  following(lists.addTracksToPlaylist as unknown as jest.Mock<Promise<void>, [string]>)
  following(lists.removeTracksFromPlaylist as unknown as jest.Mock<Promise<void>, [string]>)
  following(lists.reorderTrackInPlaylist as unknown as jest.Mock<Promise<void>, [string]>)
  for (const [name, mock] of Object.entries({ ...lists, ...player })) if (typeof mock === 'function' && 'mockName' in mock) (mock as jest.Mock).mockName(name)
  for (const mock of [lists.createPlaylist, lists.deletePlaylist, lists.addTracksToPlaylist, lists.removeTracksFromPlaylist, lists.reorderTrackInPlaylist, lists.loadPlaylist, player.skipToIndex, player.play, player.pause, player.updateTracks] as jest.Mock[]) held(mock)
  held(player.skipToNext as unknown as jest.Mock, move(1))
  held(player.skipToPrevious as unknown as jest.Mock, move(-1))
  held(player.seek as unknown as jest.Mock, async () => undefined)

  // Jellyfin and Constellarr: two connections; tokens expire, servers start redirecting, the linked user changes.
  let issued = 0
  const owners = new Map<string, Set<Account>>()
  const verified = new Set<string>()
  const reports: { event: string; token: string; session?: string }[] = []
  const connections: Connection[] = ['a', 'b'].map((name) => ({ name, serverURL: `https://${name}.example`, userId: `${name}-user`, token: null, expired: new Set(), redirect: false }))
  const issue = (connection: Connection, account: Account) => {
    if (!connection.token || connection.expired.has(connection.token)) connection.token = `${connection.name}-t${++issued}`
    const owned = owners.get(connection.token) ?? new Set()
    owners.set(connection.token, owned.add(account))
    return { serverURL: connection.serverURL, userId: connection.userId, accessToken: connection.token }
  }
  const live = (token: string) => [...(owners.get(token) ?? [])].some((account) => !account.signal.aborted)
  const fetcher = jest.fn((url: string, init?: RequestInit) => {
    const address = new URL(url)
    const token = /Token="([^"]+)"/.exec(String((init?.headers as Record<string, string>).Authorization))?.[1] ?? ''
    const connection = connections.find((c) => address.origin === c.serverURL)!
    const report = address.pathname.startsWith('/Sessions/Playing')
    if (!report && !live(token)) problem(`asked Jellyfin ${address.pathname} for an account that has ended`)
    if (report) {
      const body = JSON.parse(String(init?.body))
      reports.push({ event: address.pathname, token, session: body.PlaySessionId })
      trace(`report ${address.pathname} ${body.ItemId} ${body.PlaySessionId ?? ''}`)
    }
    return hold(() => {
      if (init?.signal?.aborted) throw new Error('aborted')
      if (connection.redirect) return new Response(null, { status: 302, headers: { Location: 'https://login.example/' } })
      if (connection.expired.has(token) || token !== connection.token) return new Response(null, { status: 401 })
      if (address.pathname === '/Users/Me') {
        verified.add(token)
        return new Response(JSON.stringify({ Id: connection.userId }))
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
      () => hold(() => issue(connection, account!), loose),
      () => hold(() => true, loose),
      fetcher as unknown as typeof fetch,
    )
    return account
  }

  // Every address the queue hands the engine: a verified sign-in of an account still going.
  const audit = (sources: string[]) => {
    for (const source of sources) {
      const token = tokenOf(source)
      if (!verified.has(token)) problem('handed the engine an address for a sign-in Jellyfin never answered')
      if (!live(token)) problem('handed the engine an address for an account that has ended')
    }
  }
  const traced = Object.fromEntries(Object.entries(musicEngine).map(([name, call]) => [name, name === 'subscribe' ? call : (...args: unknown[]) => (trace(`engine.${name}`), (call as (...a: unknown[]) => unknown)(...args))])) as MusicEngine
  const engine: MusicEngine = {
    ...traced,
    load: (tracks: MusicTrack[], options) => (audit(tracks.map((t) => t.source)), traced.load(tracks, options)),
    insert: (tracks: MusicTrack[], index) => (audit(tracks.map((t) => t.source)), traced.insert(tracks, index)),
    replaceSources: (sources) => (audit(Object.values(sources)), traced.replaceSources(sources)),
  }

  const queue = createMusicQueue({ engine, random, fetcher: fetcher as unknown as typeof fetch })
  const stop = queue.start()
  const untrace = musicEngine.subscribe({
    onTrack: (id) => trace(`event track ${id}`),
    onState: (now) => trace(`event state ${now}`),
    onError: (id) => trace(`event error ${id}`),
  })
  let connection: Connection | null = connections[0]
  void queue.connect(make(connection))
  // Whether the person last asked for silence, which nothing may override.
  let quiet = true
  const songs = () => {
    const start = Math.floor(random() * library.length)
    return library.slice(start, start + 1 + Math.floor(random() * 5))
  }
  const entry = () => pick(queue.getSnapshot().queue)
  const presses: Record<string, () => unknown> = {
    play: () => {
      quiet = false
      const chosen = songs()
      return queue.actions.play(() => hold(() => chosen, loose), { shuffle: random() < 0.3 }).catch(() => undefined)
    },
    tap: () => {
      quiet = false
      const chosen = songs()
      return queue.actions.play(chosen, { index: Math.floor(random() * chosen.length) }).catch(() => undefined)
    },
    next: () => queue.actions.next(),
    previous: () => queue.actions.previous(),
    // Added to an empty queue, songs start playing.
    playNext: () => (queue.getSnapshot().queue.length === 0 && (quiet = false), queue.actions.playNext(songs()).catch(() => undefined)),
    addToQueue: () => (queue.getSnapshot().queue.length === 0 && (quiet = false), queue.actions.addToQueue(songs()).catch(() => undefined)),
    remove: () => entry() && queue.actions.remove(entry().id),
    move: () => queue.getSnapshot().queue.length > 1 && queue.actions.move(Math.floor(random() * queue.getSnapshot().queue.length), Math.floor(random() * queue.getSnapshot().queue.length)),
    shuffle: () => queue.actions.setShuffle(!queue.getSnapshot().shuffle),
    toggle: () => {
      const { state: now, queue: queued } = queue.getSnapshot()
      // With nothing queued the press does nothing, and a press still on its way keeps its wish to play.
      if (queued.length === 0) return
      quiet = now === 'playing' || now === 'buffering'
      return queue.actions.toggle()
    },
    pause: () => ((quiet = true), queue.actions.pause()),
    film: () => ((quiet = true), queue.actions.pause()),
    // A film opened while a press still gets its music ready: whatever it was waiting for, nothing may play afterwards.
    pauseDuringStart: () => {
      const chosen = songs()
      void queue.actions.play(() => hold(() => chosen, loose)).catch(() => undefined)
      quiet = true
      return queue.actions.pause()
    },
    clear: () => ((quiet = true), queue.actions.clear()),
    signOut: () => ((quiet = true), (connection = null), queue.connect(null)),
    switchAccount: () => {
      quiet = true
      connection = connections.find((c) => c !== connection) ?? connections[0]
      return queue.connect(make(connection))
    },
    relink: () => connection && ((connection.userId = `${connection.name}-user${++issued}`), (connection.token = null)),
    expire: () => connection?.token && connection.expired.add(connection.token),
    redirect: () => connection && (connection.redirect = !connection.redirect),
    fails: () => {
      const track = trackOn()
      if (!track) return
      changeTrack(track, 'error')
      return move(1)().then(() => (trackOn() && trackOn() !== track ? (sounding(), changeTrack(trackOn()!, undefined)) : undefined))
    },
    ends: () => {
      if (!state.playing || !trackOn()) return
      if (state.index < order().length - 1) {
        state.index++
        sounding()
        changeTrack(trackOn()!, undefined)
      } else {
        state.playing = false
        changeState('paused', 'end')
      }
    },
    tick: () => {
      const track = trackOn()
      if (!state.playing || !track) return
      const at = (clock.get(track.id) ?? 0) + 1 + Math.floor(random() * 20)
      clock.set(track.id, at)
      progress(at, 60, undefined)
    },
    // Below the engine's ten-second deadline for a native call, unless MUSIC_SLOW explores what happens past it.
    time: () => jest.advanceTimersByTime(Math.floor(random() * (process.env.MUSIC_SLOW ? 25_000 : 9_000))),
  }
  const weights: [string, number][] = [
    ['release', 40], ['play', 6], ['tap', 4], ['next', 2], ['previous', 1], ['playNext', 3], ['addToQueue', 3], ['remove', 2], ['move', 2], ['shuffle', 2],
    ['toggle', 3], ['pause', 2], ['film', 1], ['pauseDuringStart', 2], ['clear', 1], ['signOut', 1], ['switchAccount', 1], ['relink', 1], ['expire', 2], ['redirect', 1],
    ['fails', 3], ['ends', 3], ['tick', 5], ['time', 3],
  ]
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
  const choose = () => {
    let roll = random() * total
    for (const [name, weight] of weights) if ((roll -= weight) < 0) return name
    return 'release'
  }
  // Releases everything, a second of time at a time, until nothing is held for longer than the engine's 20-second stall check.
  const settle = async () => {
    for (let round = 0, quietly = 0; round < 600 && quietly < 25; round++) {
      while (release()) await drain()
      jest.advanceTimersByTime(1000)
      await drain()
      quietly = native.length === 0 && loose.length === 0 ? quietly + 1 : 0
    }
    if (native.length > 0 || loose.length > 0) problem('never settled')
  }

  for (let i = 0; i < steps; i++) {
    const name = choose()
    log.push(name)
    if (name === 'release') release()
    else void Promise.resolve(presses[name]()).catch(() => undefined)
    await drain()
    trace(`app ${queue.getSnapshot().queue.map((e) => e.id.split('-')[1]).join(',')} on ${queue.getSnapshot().current?.id.split('-')[1]}`)
  }
  await settle()

  // Settled: the app's queue is the native one, nothing plays that should not, and nothing is left on disk but the queue.
  const snapshot = queue.getSnapshot()
  const ids = order().map(keyOf)
  if (ids.join() !== snapshot.queue.map((e) => e.id).join()) problem(`the app shows ${snapshot.queue.length} songs, the engine holds ${ids.length}`)
  else if (snapshot.queue.length > 0 && keyOf(on() ?? '') !== snapshot.current?.id) problem('the app and the engine are on different songs')
  if (state.playing && ids.length === 0) problem('plays with nothing queued')
  if (state.playing && quiet) problem('plays after the person asked for silence')
  if (state.playing && order().some((id) => !live(tokenOf(state.playlists.get(state.loaded!)!.find((t) => t.id === id)!.url)))) problem('plays for an account that has ended')
  if (state.playlists.size > (ids.length > 0 ? 1 : 0)) problem(`left ${state.playlists.size} playlists natively`)

  // Signed out, every start has its stop, and every conversion that played its end.
  void queue.connect(null)
  await settle()
  const open = new Map<string, number>()
  for (const { event, token } of reports) {
    if (event === '/Sessions/Playing') open.set(token, (open.get(token) ?? 0) + 1)
    if (event === '/Sessions/Playing/Stopped' && (open.get(token) ?? 0) > 0) open.set(token, open.get(token)! - 1)
    if (event === '/Sessions/Playing' && open.get(token)! > 1) problem('started a second song before stopping the first')
  }
  if ([...open.values()].some((count) => count > 0)) problem('a start without a stop')
  const ended = new Set(reports.filter((r) => r.event === '/Sessions/Playing/Stopped').map((r) => r.session))
  for (const address of played) {
    const session = new URL(address).searchParams.get('playSessionId')
    if (session && !ended.has(session)) problem(`a conversion that played was never ended${tracing ? ` (${session})` : ''}`)
  }
  if (state.playing) problem('plays after signing out')
  if (state.playlists.size > 0) problem(`left ${state.playlists.size} playlists after signing out`)
  stop()
  untrace()
  return { problems: [...new Set(problems)], log }
}

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

it(`keeps the app, the engine and Jellyfin consistent over ${runs} random interleavings`, async () => {
  const found = new Map<string, number[]>()
  // Runs carry the adapter's module state from one to the next, so MUSIC_SEED replays every run up to it and traces that one.
  const only = Number(process.env.MUSIC_SEED ?? 0)
  for (let seed = 1; seed <= (only || runs); seed++) {
    const { problems, log } = await scenario(seed, seed === only)
    if (only && seed !== only) continue
    for (const text of problems) {
      const kind = text.split(' (after')[0]
      if (!found.has(kind)) console.log(`seed ${seed}: ${text}\n  steps: ${log.join(only ? '\n' : ' ')}`)
      found.set(kind, [...(found.get(kind) ?? []), seed])
    }
  }
  expect(Object.fromEntries([...found].map(([kind, seeds]) => [kind, `${seeds.length} runs, first seed ${seeds[0]}`]))).toEqual({})
}, 600_000)
