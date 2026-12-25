import { ApiError } from '@/api/client'
import { artworkURL, audioItems, audioSource, playsOriginal, type AudioItem, type JellyfinSession } from '@/api/jellyfin'
import type { Account } from '@/player/account'
import { volumes } from '@/player/loudness'
import type { MusicEngine, MusicState, MusicTrack, RepeatMode } from '@/player/music-engine'
import { createMusicReports } from '@/player/music-reports'

// One song as a screen hands it over.
export type Song = {
  // The Constellarr track id, or the file path on an album without a tracklist: what the album's list marks as playing.
  key: string
  title: string
  artist: string
  album: string
  duration: number
  // The Constellarr cover path, for Poster.
  cover: string | null
  // The Jellyfin item that streams it.
  itemId: string
  // The Jellyfin album, whose picture the lock screen shows; a song has one of its own only when its file carries it.
  albumItemId: string
  format: string
  lossless: boolean
  albumId: string
  artistId: string
}

// id is unique per place in the queue, so the same song can be queued twice, and it names the song's Jellyfin conversion. converted: Jellyfin converts format for this phone.
export type QueueEntry = Song & { id: string; converted: boolean }

export type MusicSnapshot = {
  queue: QueueEntry[]
  // -1 and null while nothing is queued.
  index: number
  current: QueueEntry | null
  state: MusicState
  shuffle: boolean
  repeat: RepeatMode
  // Something to tell the person, such as a skipped song; id changes even when the message repeats.
  notice: { id: number; message: string } | null
}

export type MusicProgress = { position: number; duration: number }

type Dependencies = {
  engine: MusicEngine
  random?: () => number
  fetcher?: typeof fetch
  // Called before the queue asks Jellyfin about songs and albums; what it returns takes the answer, favourites included.
  reading?: () => ((items: AudioItem[]) => void) | undefined
  // The person pressed the favourite button on the lock screen or notification for a song.
  favourite?: (itemId: string, on: boolean) => void
}

// Songs as a screen hands them over, or a lookup that finds them, which stops when its signal aborts.
export type Songs = Song[] | ((signal: AbortSignal) => Promise<Song[]>)

export type MusicQueue = ReturnType<typeof createMusicQueue>

const failuresToStop = 3

// Formats whose original file failed on this phone during this run: songs in them convert from then on. The table guesses;
// a phone's own decoders and system version decide.
const refused = new Set<string>()
// Songs asked about in one request, which keeps the address short.
const batch = 100
// How long, in milliseconds, the first song waits for its loudness before it starts without it; Jellyfin usually answers well within it.
const loudnessWait = 300
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// One queue, from the press that made it until it is replaced or cleared, with everything begun for it. Its hold gives out only
// sign-ins Jellyfin has answered under, and once the run ends, or its account does, the hold is let go and its work stops.
type Run = ReturnType<typeof createRun>
function createRun(account: Account | null, shuffle: boolean) {
  const lifetime = new AbortController()
  const end = () => lifetime.abort()
  const hold = account?.hold() ?? null
  account?.signal.addEventListener('abort', end)
  lifetime.signal.addEventListener('abort', () => (hold?.release(), account?.signal.removeEventListener('abort', end)))
  if (account?.signal.aborted) end()
  return {
    signal: lifetime.signal,
    end,
    hold,
    queue: [] as QueueEntry[],
    shuffle,
    // The order before shuffling, while shuffle is on; additions made while the press still looked up its songs.
    unshuffled: null as QueueEntry[] | null,
    added: [] as { songs: Song[]; where: 'next' | 'end' }[],
    // Songs removed that the engine may still play until it has taken them out, which reports still close.
    leaving: new Map<string, QueueEntry>(),
    // Jellyfin's songs and albums by id, the volume and heart each entry was handed to the engine with.
    items: new Map<string, AudioItem>(),
    handed: new Map<string, number | undefined>(),
    hearts: new Map<string, boolean>(),
    // The one renewal every failure waits for, the first song that failed and where it had got to, the failures in a row of the
    // song playing, and failed songs ahead, told about when playback passes them.
    renewal: null as Promise<boolean> | null,
    stranded: null as { id: string; position: number } | null,
    failures: 0,
    skipped: [] as QueueEntry[],
  }
}

// What a step of a run that has ended throws; whatever took the step stops there without a word.
const over = Symbol('over')
const step = <T>(run: Run, work: Promise<T> | T) =>
  Promise.resolve(work).finally(() => {
    if (run.signal.aborted) throw over
  })
const quietly = (error: unknown) => {
  if (error !== over) throw error
}
const listening = (listeners: Set<() => void>) => (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener))

// The queue the app shows, kept in step with the engine's.
export function createMusicQueue({ engine, random = Math.random, fetcher = fetch, reading, favourite }: Dependencies) {
  let connection: (() => Account) | null = null
  let account: Account | null = null
  // The queue on the engine, and a press still looking up its songs or signing in, which replaces it when it is ready.
  let current = createRun(null, false)
  let pending: Run | null = null
  // Runs replaced or cleared whose songs the engine may still play until the latest load or clear is done; reports close them.
  let outgoing: Run[] = []
  let replacements = 0
  const retire = (run: Run, replaced: Promise<void>) => {
    outgoing.push(run)
    const mine = ++replacements
    const drop = () => void (mine === replacements && (outgoing = []))
    replaced.then(drop, drop)
  }
  let snapshot: MusicSnapshot = { queue: [], index: -1, current: null, state: 'idle', shuffle: false, repeat: 'off', notice: null }
  let progress: MusicProgress = { position: 0, duration: 0 }
  const listeners = new Set<() => void>()
  const progressListeners = new Set<() => void>()
  let currentId: string | null = null
  // Whether the person wants music playing; a song gone back to after a failure plays only then.
  let wanted = false
  // Entry ids name Jellyfin conversions, so they stay unique across launches.
  const launch = `${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`
  let entries = 0
  let favourites: Record<string, boolean | undefined> = {}
  let notices = 0

  const publish = (change: Partial<Pick<MusicSnapshot, 'state' | 'repeat' | 'notice'>> = {}) => {
    const { queue, shuffle } = current
    const index = queue.findIndex((entry) => entry.id === currentId)
    snapshot = { ...snapshot, ...change, queue, shuffle, index, current: queue[index] ?? null }
    listeners.forEach((listener) => listener())
  }
  const setProgress = (next: MusicProgress) => {
    progress = next
    progressListeners.forEach((listener) => listener())
  }
  const note = (message: string) => publish({ notice: { id: ++notices, message } })
  // Controls report a refusal instead of throwing into a press handler.
  const control =
    <A extends unknown[]>(work: (...args: A) => Promise<unknown>) =>
    (...args: A) =>
      work(...args).then(() => undefined, (error: unknown) => error !== over && note('Music did not respond. Try again.'))
  // An engine call that changes what is queued and fails leaves the engine's queue unknown, so both are cleared rather than
  // the app showing a queue that may not be there.
  const change = (run: Run, work: Promise<void>) => step(run, work.catch((error: unknown) => Promise.resolve(run === current && clear()).then(() => Promise.reject(error))))
  const signedIn = (run: Run, fresh = false) => step(run, run.hold ? run.hold.signedIn(fresh) : Promise.reject(new ApiError('unauthorized', 'Connect to your server to play music.')))
  const enter = (songs: Song[]) => songs.map((song): QueueEntry => ({ ...song, id: `${launch}-${++entries}`, converted: !playsOriginal(song.format) || refused.has(song.format.toLowerCase()) }))
  const shuffled = <T>(list: T[]) => {
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
    }
    return copy
  }
  const sources = (session: JellyfinSession, list: QueueEntry[]) => Object.fromEntries(list.map((entry) => [entry.id, audioSource(session, entry, entry.id)]))
  const tracks = (run: Run, list: QueueEntry[], session: JellyfinSession) => {
    const levels = volumes(run.queue, run.shuffle, run.items)
    return list.map(({ id, title, artist, album, duration, converted, format, albumItemId, ...entry }): MusicTrack => {
      const source = audioSource(session, { ...entry, format }, id)
      return { id, title, artist, album, duration, source, format: converted ? undefined : format, artworkURL: artworkURL(session, albumItemId), volume: levels[id] }
    })
  }

  // Songs in batches from the first to play, each stored with its albums at once, so no song plays with its own gain while its
  // album's is on the way, and only for songs still queued. Resolves when the first batch is in; a batch that fails changes nothing.
  function measure(run: Run, list: QueueEntry[], session: JellyfinSession) {
    const ids = [...new Set(list.map((entry) => entry.itemId))].filter((id) => !run.items.has(id))
    const ask = (some: string[]) => step(run, audioItems(session, some, run.signal, fetcher))
    const measured = async (some: string[]) => {
      await step(run, undefined)
      const heard = reading?.()
      const answered = await ask(some)
      const queued = new Set(run.queue.map((entry) => entry.itemId))
      const songs = answered.filter((song) => queued.has(song.Id))
      const albums = [...new Set(songs.flatMap((song) => (song.AlbumId && !run.items.has(song.AlbumId) ? [song.AlbumId] : [])))]
      const found = [...songs, ...(albums.length ? await ask(albums) : [])]
      found.forEach((item) => run.items.set(item.Id, item))
      heard?.(found)
      if (run === current) level()
    }
    const first = measured(ids.slice(0, batch)).catch(() => undefined)
    void (async () => {
      for (let i = batch; i < ids.length && !run.signal.aborted; i += batch) await first.then(() => measured(ids.slice(i, i + batch))).catch(() => undefined)
    })()
    return first
  }

  // Hands the engine each volume that changed. The playing song keeps the one it started with, so rearranging the queue
  // around it never moves it; only a measurement that arrives after it started reaches it.
  function level() {
    const run = current
    const changed: Record<string, number> = {}
    for (const [id, volume] of Object.entries(volumes(run.queue, run.shuffle, run.items))) {
      const was = run.handed.get(id)
      if (!run.handed.has(id) || volume === was || (id === currentId && was !== undefined)) continue
      run.handed.set(id, volume)
      // A volume no longer known, such as an album's after shuffling, plays unchanged again.
      changed[id] = volume ?? 1
    }
    if (Object.keys(changed).length) engine.setVolumes(changed).catch(() => undefined)
  }
  // Hands the engine each queued entry's favourite that changed, for the lock screen.
  function heart() {
    const run = current
    const changed: Record<string, boolean> = {}
    for (const entry of run.queue) {
      const on = favourites[entry.itemId] ?? false
      if (run.hearts.get(entry.id) === on || (!run.hearts.has(entry.id) && !on)) continue
      changed[entry.id] = on
      run.hearts.set(entry.id, on)
    }
    if (Object.keys(changed).length) engine.setFavourites(changed).catch(() => undefined)
  }
  const handOver = (run: Run, loaded: MusicTrack[]) => {
    loaded.forEach((track) => run.handed.set(track.id, track.volume))
    level()
    heart()
  }
  // Forgets what belonged to songs no longer queued.
  function prune(run: Run) {
    const ids = new Set(run.queue.map((entry) => entry.id))
    for (const map of [run.handed, run.hearts]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id)
    const songs = new Set(run.queue.map((entry) => entry.itemId))
    const albums = new Set([...songs].map((id) => run.items.get(id)?.AlbumId))
    for (const id of run.items.keys()) if (!songs.has(id) && !albums.has(id)) run.items.delete(id)
    run.skipped = run.skipped.filter((entry) => ids.has(entry.id))
  }
  // Additions are not shuffled: they go where they were asked for, in the shuffled order and in the order shuffle returns to.
  function place(run: Run, list: QueueEntry[], where: 'next' | 'end', after: string | null) {
    const at = (queue: QueueEntry[]) => (where === 'next' ? queue.findIndex((entry) => entry.id === after) + 1 : queue.length)
    const insert = (queue: QueueEntry[], index = at(queue)) => [...queue.slice(0, index), ...list, ...queue.slice(index)]
    if (run.unshuffled) run.unshuffled = insert(run.unshuffled)
    const index = at(run.queue)
    run.queue = insert(run.queue, index)
    return index
  }

  const cancel = () => {
    pending?.end()
    pending = null
  }
  // Puts run on the engine in place of the queue there; replace hands the engine over, and until it is done the songs of the
  // queue replaced may still play, so reports close them.
  const takeOver = (run: Run, id: string | null, replace: () => Promise<void>) => {
    const old = current
    old.end()
    current = run
    currentId = id
    wanted = id !== null
    setProgress({ position: 0, duration: run.queue.find((entry) => entry.id === id)?.duration ?? 0 })
    publish({ state: id === null ? 'idle' : 'buffering', notice: null })
    const replaced = replace()
    retire(old, replaced)
    return replaced
  }

  // The start is the person's from the press, before its songs are looked up: a later press, a clear, an account change, a
  // pause or the caller's signal ends it quietly, and the queue playing stays as it was. Additions made meanwhile join it.
  // Shuffle without an index starts anywhere; leaving shuffle out keeps the current setting. Rejects with an ApiError when the
  // sign-in fails, such as when Jellyfin needs the password, redirects or refuses it.
  async function play(songs: Songs, options: { index?: number; shuffle?: boolean; signal?: AbortSignal } = {}) {
    cancel()
    const run = (pending = createRun(account, options.shuffle ?? snapshot.shuffle))
    const leave = () => run.end()
    options.signal?.addEventListener('abort', leave)
    if (options.signal?.aborted) run.end()
    try {
      const chosen = await step(run, typeof songs === 'function' ? songs(run.signal) : songs)
      if (chosen.length === 0) return run.end()
      const list = enter(chosen)
      const first = list[options.index ?? (run.shuffle ? Math.floor(random() * list.length) : 0)] ?? list[0]
      run.queue = run.shuffle ? [first, ...shuffled(list.filter((entry) => entry !== first))] : list
      run.unshuffled = run.shuffle ? list : null
      const session = await signedIn(run)
      const start = run.queue.indexOf(first)
      await step(run, Promise.race([measure(run, [...run.queue.slice(start), ...run.queue.slice(0, start)], session), wait(loudnessWait)]))
      for (const { songs: more, where } of run.added) place(run, enter(more), where, first.id)
      options.signal?.removeEventListener('abort', leave)
      pending = null
      const loaded = tracks(run, run.queue, session)
      await change(run, takeOver(run, first.id, () => engine.load(loaded, { index: run.queue.indexOf(first) })))
      handOver(run, loaded)
    } catch (error) {
      if (run !== current) run.end()
      if (pending === run) pending = null
      quietly(error)
    } finally {
      options.signal?.removeEventListener('abort', leave)
    }
  }

  async function add(songs: Song[], where: 'next' | 'end') {
    if (songs.length === 0) return
    if (pending) return void pending.added.push({ songs, where })
    if (current.queue.length === 0) return play(songs)
    const run = current
    const session = await signedIn(run)
    const list = enter(songs)
    const index = place(run, list, where, currentId)
    void measure(run, list, session)
    const loaded = tracks(run, list, session)
    publish()
    await change(run, engine.insert(loaded, index))
    handOver(run, loaded)
  }

  async function remove(id: string) {
    const run = current
    const entry = run.queue.find((item) => item.id === id)
    if (!entry) return
    if (run.queue.length === 1) return clear()
    run.leaving.set(id, entry)
    run.queue = run.queue.filter((item) => item.id !== id)
    run.unshuffled = run.unshuffled?.filter((entry) => entry.id !== id) ?? null
    prune(run)
    publish()
    await change(run, engine.remove([id]))
    run.leaving.delete(id)
    level()
  }

  async function move(from: number, to: number) {
    const run = current
    const queue = [...run.queue]
    const [entry] = queue.splice(from, 1)
    if (!entry) return
    queue.splice(to, 0, entry)
    run.queue = queue
    publish()
    await change(run, engine.arrange(queue.map((item) => item.id)))
    level()
  }

  // The current song stays where it is and keeps playing; on shuffles what follows it, off restores the order around it.
  async function setShuffle(on: boolean) {
    const run = current
    if (on === run.shuffle) return
    const { queue, index } = snapshot
    run.queue = on ? [...queue.slice(0, index + 1), ...shuffled(queue.slice(index + 1))] : (run.unshuffled ?? queue)
    run.unshuffled = on ? queue : null
    run.shuffle = on
    publish()
    if (run.queue.length > 0) await change(run, engine.arrange(run.queue.map((entry) => entry.id)))
    level()
  }

  async function toggle() {
    const run = current
    if (snapshot.state === 'playing' || snapshot.state === 'buffering') return pause()
    wanted = true
    run.failures = 0
    if (!(await goBack(run)) && snapshot.state === 'ended' && run.queue.length > 0) await step(run, engine.skipTo(run.queue[0].id))
    await step(run, engine.play())
  }

  // Also takes back a start still on its way and any wish to resume, such as when a film opens.
  async function pause() {
    cancel()
    wanted = false
    await engine.pause()
  }

  async function clear() {
    cancel()
    await takeOver(createRun(account, current.shuffle), null, () => engine.clear())
  }

  // The engine has already gone on by itself. A failure asks for the sign-in again; the server returns the same token while it
  // still works, so only a new token or address means it had expired, and then the queue gets new addresses and goes back.
  async function failed(run: Run, id: string) {
    const entry = run.queue.find((item) => item.id === id)
    if (!entry) return
    const playing = id === currentId
    const position = playing ? progress.position : 0
    run.stranded ??= { id, position }
    // Only a song already converted is lost; an original still has its conversion to try.
    if (playing && entry.converted) run.failures++
    try {
      // A queue cleared in the same moment asks for no sign-in.
      run.renewal ??= step(run, undefined).then(() => renew(run)).finally(() => (run.renewal = null))
      if (await step(run, run.renewal)) return
    } catch (error) {
      if (error === over) throw error
      // A song ahead can wait: the one playing may still finish, and the engine stops by itself at a song that fails.
      if (!playing) return void run.skipped.push(entry)
      await step(run, engine.pause())
      const message = error instanceof ApiError ? error.message : 'Music stopped, because the Jellyfin sign-in could not be renewed.'
      // Every song that fails while the network is gone asks again; the person hears it once.
      return snapshot.notice?.message === message ? undefined : note(message)
    }
    // The server answered, so the file itself failed: an original gets one try as a conversion before it counts.
    if (!entry.converted) return convert(run, entry, position)
    if (playing && run.failures >= failuresToStop) return note(`Music stopped, because ${failuresToStop} songs in a row could not play.`)
    if (run.queue.indexOf(entry) > snapshot.index) run.skipped.push(entry)
    else note(`“${entry.title}” could not play, so it was skipped.`)
  }

  async function renew(run: Run) {
    const before = run.hold?.session
    const session = await signedIn(run, true)
    if (session.accessToken === before?.accessToken && session.serverURL === before.serverURL) return false
    await step(run, engine.replaceSources(sources(session, run.queue)))
    await goBack(run)
    return true
  }

  // Back to the converted song when playback was on it or went past it because it failed.
  async function convert(run: Run, entry: QueueEntry, position: number) {
    refused.add(entry.format.toLowerCase())
    const session = await signedIn(run)
    const change = (item: QueueEntry) => (item.format === entry.format && !item.converted ? { ...item, converted: true } : item)
    const before = run.queue
    run.queue = run.queue.map(change)
    run.unshuffled = run.unshuffled?.map(change) ?? null
    const changed = run.queue.filter((item, index) => item !== before[index])
    publish()
    if (changed.length > 0) await step(run, engine.replaceSources(sources(session, changed)))
    if (run.queue.findIndex((item) => item.id === entry.id) > snapshot.index && snapshot.state !== 'ended') return
    if (run.stranded?.id === entry.id) run.stranded = null
    await back(run, entry.id, position)
  }

  // Back to the first song that failed, where it had got to, when playback was on it, has gone past it, or ended; a song
  // still ahead plays in its turn.
  async function goBack(run: Run) {
    const target = run.stranded
    const at = target ? run.queue.findIndex((item) => item.id === target.id) : -1
    if (!target || at === -1 || (at > snapshot.index && snapshot.state !== 'ended')) return false
    run.stranded = null
    await back(run, target.id, target.position)
    return true
  }
  // Going back carries on the song's listen in the reports, and plays only while the person still wants music.
  async function back(run: Run, id: string, position: number) {
    reports.returning(id)
    await step(run, engine.skipTo(id))
    if (position > 0) await step(run, engine.seek(position))
    if (wanted) await step(run, engine.play())
  }

  // A failed song ahead is told about once playback passes where it was.
  const announce = (index: number) => {
    const run = current
    const passed = run.skipped.filter((entry) => run.queue.indexOf(entry) < index)
    if (passed.length === 0) return
    run.skipped = run.skipped.filter((entry) => !passed.includes(entry))
    note(passed.length === 1 ? `“${passed[0].title}” could not play, so it was skipped.` : `${passed.length} songs could not play, so they were skipped.`)
  }

  // A new account from the connection. One that ends by itself, because Constellarr handed over another Jellyfin user's
  // sign-in, is replaced the same way, and its music ends.
  function adopt() {
    const next = connection?.() ?? null
    account = next
    next?.signal.addEventListener('abort', () => {
      if (account !== next) return
      adopt()
      void clear().then(() => note('Your Jellyfin account changed, so the music stopped.'), () => undefined)
    })
  }

  const reports = createMusicReports((id) => {
    for (const run of [current, ...outgoing]) {
      const entry = run.queue.find((item) => item.id === id) ?? run.leaving.get(id)
      if (entry) return { ...entry, hold: run.hold ?? { session: null } }
    }
  }, fetcher)

  // The engine's own events, taken only for the queue on it: what it plays, whether it plays, how far, and what failed.
  const start = () => {
    const stops = [engine.subscribe(reports), engine.subscribe({
      onTrack: (id) => {
        if (id === currentId || !current.queue.some((entry) => entry.id === id)) return
        currentId = id
        setProgress({ position: 0, duration: current.queue.find((entry) => entry.id === id)?.duration ?? 0 })
        publish()
        announce(snapshot.index)
      },
      onState: (state) => {
        publish({ state: current.queue.length > 0 ? state : 'idle' })
        if (state === 'ended') announce(Infinity)
      },
      onProgress: (position, duration) => {
        const run = current
        // Music that plays ends a run of failures, and from the first song that failed on there is nothing to go back to,
        // unless a renewal under way may still go back to it.
        if (position > 0) {
          run.failures = 0
          if (run.stranded && !run.renewal && run.queue.findIndex((item) => item.id === run.stranded?.id) <= snapshot.index) run.stranded = null
        }
        setProgress({ position, duration })
      },
      onError: (id) => void failed(current, id).catch((error: unknown) => error !== over && note('Music stopped, because a song could not play.')),
      onFavourite: (id, on) => {
        const entry = current.queue.find((item) => item.id === id)
        if (!entry) return
        current.hearts.set(id, on)
        favourite?.(entry.itemId, on)
      },
    })]
    return () => stops.forEach((stop) => stop())
  }

  return {
    start,
    // Where the queue's accounts come from; null while signed out. Each change ends the last account and its music.
    connect: (make: (() => Account) | null) => {
      const old = account
      account = null
      old?.end()
      connection = make
      adopt()
      return clear().catch(() => undefined)
    },
    account: () => account,
    // The verified sign-in of the queue on the engine, so other Jellyfin requests need not ask for one.
    signedIn: () => current.hold?.session ?? null,
    // Favourites by Jellyfin item, as every heart in the app shows them.
    setFavourites: (next: Record<string, boolean | undefined>) => {
      favourites = next
      heart()
    },
    note,
    getSnapshot: () => snapshot,
    subscribe: listening(listeners),
    getProgress: () => progress,
    subscribeProgress: listening(progressListeners),
    actions: {
      play,
      playNext: (songs: Song[]) => add(songs, 'next').catch(quietly),
      addToQueue: (songs: Song[]) => add(songs, 'end').catch(quietly),
      toggle: control(toggle),
      pause: control(pause),
      next: control(() => engine.next()),
      previous: control(() => engine.previous()),
      seek: control((seconds: number) => engine.seek(seconds)),
      skipTo: control((id: string) => engine.skipTo(id)),
      move: control(move),
      remove: control(remove),
      clear: control(clear),
      setRepeat: control(async (mode: RepeatMode) => (publish({ repeat: mode }), engine.setRepeat(mode))),
      setShuffle: control(setShuffle),
      dismissNotice: () => publish({ notice: null }),
    },
  }
}
