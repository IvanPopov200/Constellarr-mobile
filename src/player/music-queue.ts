import { ApiError } from '@/api/client'
import { artworkURL, audioItems, audioSource, playsOriginal, type AudioItem, type JellyfinSession } from '@/api/jellyfin'
import { inTime, type Account } from '@/player/account'
import { volumes } from '@/player/loudness'
import { QueueLostError, type MusicEngine, type MusicState, type MusicTrack, type RepeatMode } from '@/player/music-engine'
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
// Songs asked about in one request, which keeps the address short.
const batch = 100
// How long, in milliseconds, the first song waits for its loudness before it starts without it; Jellyfin usually answers well within it.
const loudnessWait = 300
// Waits ms, or less once signal aborts, leaving no timer behind.
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })

// One queue, from the press that made it until it is replaced or cleared, with everything begun for it. Its hold gives out only
// sign-ins Jellyfin has answered under, and once the run ends, or its account does, the hold is let go.
type Run = ReturnType<typeof createRun>
function createRun(account: Account | null, shuffle: boolean) {
  const lifetime = new AbortController()
  const end = () => lifetime.abort()
  const hold = account?.hold() ?? null
  account?.signal.addEventListener('abort', end)
  lifetime.signal.addEventListener('abort', () => (hold?.release(), account?.signal.removeEventListener('abort', end)))
  if (account?.signal.aborted) end()
  return {
    account,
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
    // The order the engine has confirmed, and the changes sent to it since the first it has not answered yet, as they were sent.
    settled: [] as string[],
    changes: [] as { edit: (ids: string[]) => string[]; done?: boolean }[],
  }
}

// What act throws for a run that is no longer the person's; whatever was going on for it stops there without a word.
const over = Symbol('over')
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
  // The song the engine last said it is on, also one the queue had taken out by then.
  let engineOn: string | null = null
  // Whether the person wants music playing: set by what they press and by the engine starting, taken back by any pause, theirs
  // or from outside the app. Nothing starts playback without it.
  let wanted = false
  // Pauses asked of the engine and not done yet: music that starts meanwhile was asked for before them.
  let pausing = 0
  // Formats whose original file failed on this phone: songs in them convert from then on. The table guesses; a phone's own
  // decoders and system version decide.
  const refused = new Set<string>()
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
  // The engine emptied itself, as it does after a call it could not finish in time: the queue goes too, and the person is told.
  const lost = (run: Run) => {
    // An empty queue has nothing to lose, as when next is pressed with nothing queued, and one replaced since is gone already.
    if (run !== current || run.queue.length === 0) return Promise.resolve()
    const cleared = empty().catch(() => undefined)
    note('The music engine stopped answering, so the queue was cleared.')
    return cleared
  }
  // A call that changes nothing the person sees needs no word when refused, unless the engine lost the queue.
  const lostFor = (run: Run) => (error: unknown) => void (error instanceof QueueLostError && lost(run))
  // Controls report a refusal instead of throwing into a press handler.
  const control =
    <A extends unknown[]>(work: (...args: A) => Promise<unknown>) =>
    (...args: A) => {
      const run = current
      return work(...args).then(
        () => undefined,
        (error: unknown) => (error === over ? undefined : error instanceof QueueLostError ? lost(run) : note('Music did not respond. Try again.')),
      )
    }

  // The one way work for a run reaches anything outside it: the engine, Jellyfin, a cache or the screen. It acts only while the
  // run is still the pending or current one and its account lives, checked in the same tick as the effect, so nothing begun for
  // one queue or person can land in another however late its awaits come back.
  const alive = (run: Run) => !run.signal.aborted && (run === current || run === pending) && run.account === account
  const act = <T>(run: Run, effect: () => T): T => {
    if (!alive(run)) throw over
    return effect()
  }
  // The only way music starts, and only while the person wants it.
  const start = (run: Run) => act(run, () => (wanted ? engine.play() : undefined))
  // An engine call that changes what is queued, with the same change to a list of ids. When the call fails the queue becomes
  // what the engine has, its confirmed order with the changes still on their way, or is cleared when the engine lost it, and
  // the person is told which.
  const change = (run: Run, edit: (ids: string[]) => string[], work: Promise<void>, undo?: () => void) => {
    const known = run.queue.map((entry): [string, QueueEntry] => [entry.id, entry])
    const mine: Run['changes'][number] = { edit }
    run.changes.push(mine)
    return work.then(
      () => {
        mine.done = true
        while (run.changes[0]?.done) run.settled = run.changes.shift()!.edit(run.settled)
      },
      async (error: unknown) => {
        run.changes.splice(run.changes.indexOf(mine), 1)
        if (!alive(run)) throw over
        if (error instanceof QueueLostError) await lost(run)
        else {
          undo?.()
          const entries = new Map([...known, ...run.queue.map((entry): [string, QueueEntry] => [entry.id, entry])])
          run.queue = run.changes.reduce((ids, later) => later.edit(ids), run.settled).flatMap((id) => entries.get(id) ?? [])
          const ids = new Set(run.queue.map((entry) => entry.id))
          // The engine may have gone on to a song the change took out and now brings back.
          if (engineOn !== null && ids.has(engineOn)) currentId = engineOn
          const kept = run.unshuffled?.filter((entry) => ids.has(entry.id))
          if (kept) run.unshuffled = [...kept, ...run.queue.filter((entry) => !kept.some((item) => item.id === entry.id))]
          publish()
          note('Music did not respond, so the queue is as it was.')
        }
        throw over
      },
    )
  }
  const arranged = (order: string[]) => (ids: string[]) => [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))]

  const signedIn = (run: Run, fresh = false) => (run.hold ? run.hold.signedIn(fresh) : Promise.reject(new ApiError('unauthorized', 'Connect to your server to play music.')))
  const enter = (songs: Song[]) => songs.map((song): QueueEntry => ({ ...song, id: `${launch}-${++entries}`, converted: !playsOriginal(song.format) || refused.has(song.format.toLowerCase()) }))
  const shuffled = <T>(list: T[]) => {
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
    }
    return copy
  }
  // Addresses carry the token, so they are made only inside act, in the tick they are handed over.
  const sources = (session: JellyfinSession, list: QueueEntry[]) => Object.fromEntries(list.map((entry) => [entry.id, audioSource(session, entry, entry.id)]))
  const tracks = (run: Run, list: QueueEntry[], session: JellyfinSession) => {
    const levels = volumes(run.queue, run.shuffle, run.items)
    return list.map((entry): MusicTrack => {
      const { id, title, artist, album, duration, converted, format, albumItemId } = entry
      const source = audioSource(session, entry, id)
      return { id, title, artist, album, duration, source, format: converted ? undefined : format, artworkURL: artworkURL(session, albumItemId), volume: levels[id] }
    })
  }

  // Songs in batches from the first to play, each stored with its albums at once, so no song plays with its own gain while its
  // album's is on the way, and only for songs still queued. Resolves when the first batch is in; a batch that fails changes nothing.
  function measure(run: Run, list: QueueEntry[], session: JellyfinSession) {
    const ids = [...new Set(list.map((entry) => entry.itemId))].filter((id) => !run.items.has(id))
    const ask = (some: string[]) => act(run, () => audioItems(session, some, run.signal, fetcher))
    const measured = async (some: string[]) => {
      const heard = act(run, () => reading?.())
      const answered = await ask(some)
      const queued = new Set(run.queue.map((entry) => entry.itemId))
      const songs = answered.filter((song) => queued.has(song.Id))
      const albums = [...new Set(songs.flatMap((song) => (song.AlbumId && !run.items.has(song.AlbumId) ? [song.AlbumId] : [])))]
      const found = [...songs, ...(albums.length ? await ask(albums) : [])]
      act(run, () => {
        found.forEach((item) => run.items.set(item.Id, item))
        heard?.(found)
        if (run === current) level()
      })
    }
    const first = measured(ids.slice(0, batch)).catch(() => undefined)
    void (async () => {
      for (let i = batch; i < ids.length && alive(run); i += batch) await first.then(() => measured(ids.slice(i, i + batch))).catch(() => undefined)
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
    if (Object.keys(changed).length) engine.setVolumes(changed).catch(lostFor(run))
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
    if (Object.keys(changed).length) engine.setFavourites(changed).catch(lostFor(run))
  }
  const handOver = (run: Run, loaded: MusicTrack[]) =>
    act(run, () => {
      loaded.forEach((track) => run.handed.set(track.id, track.volume))
      level()
      heart()
    })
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

  // Ends a press that has not started; what was added to it goes to the queue playing. With none playing it is a press of its
  // own when the first ended by itself, by failing or its page closing, and is dropped when the person moved on or paused.
  const cancel = (alone = false) => {
    const left = pending
    pending = null
    left?.end()
    if (!alone && current.queue.length === 0) return
    for (const { songs, where } of left?.added ?? [])
      void add(songs, where).catch((error: unknown) => error === over || note(error instanceof ApiError ? error.message : 'Music did not respond. Try again.'))
  }
  // Puts run on the engine in place of the queue there; replace hands the engine over, and until it is done the songs of the
  // queue replaced may still play, so reports close them.
  const takeOver = (run: Run, id: string | null, replace: () => Promise<void>) => {
    const old = current
    old.end()
    current = run
    currentId = id
    run.settled = run.queue.map((entry) => entry.id)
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
  // lookup or the sign-in fails or takes too long, such as when Jellyfin needs the password, redirects or refuses it.
  async function play(songs: Songs, options: { index?: number; shuffle?: boolean; signal?: AbortSignal } = {}) {
    cancel()
    const run = (pending = createRun(account, options.shuffle ?? snapshot.shuffle))
    const leave = () => (pending === run ? cancel(true) : run.end())
    options.signal?.addEventListener('abort', leave)
    if (options.signal?.aborted) leave()
    let refusal: ApiError | undefined
    try {
      const chosen = typeof songs === 'function' ? await inTime(songs, 'The songs did not load within 10 seconds. Check your connection, then try again.', run.signal) : songs
      if (chosen.length === 0 || !alive(run)) throw over
      const list = enter(chosen)
      const first = list[options.index ?? (run.shuffle ? Math.floor(random() * list.length) : 0)] ?? list[0]
      run.queue = run.shuffle ? [first, ...shuffled(list.filter((entry) => entry !== first))] : list
      run.unshuffled = run.shuffle ? list : null
      const session = await signedIn(run)
      const begin = run.queue.indexOf(first)
      await Promise.race([measure(run, [...run.queue.slice(begin), ...run.queue.slice(0, begin)], session), wait(loudnessWait, run.signal)])
      const loaded = act(run, () => {
        for (const { songs: more, where } of run.added) place(run, enter(more), where, first.id)
        options.signal?.removeEventListener('abort', leave)
        pending = null
        const handed = tracks(run, run.queue, session)
        return { handed, loading: takeOver(run, first.id, () => engine.load(handed, { index: run.queue.indexOf(first) })) }
      })
      // A queue the engine did not take is not shown, and the press says why.
      await loaded.loading.catch(() => {
        if (!alive(run)) throw over
        void empty().catch(() => undefined)
        throw (refusal = new ApiError('network', 'The music engine did not answer, so the music did not start. Try again.'))
      })
      handOver(run, loaded.handed)
    } catch (error) {
      // A press that is no longer the person's ends quietly, whatever stopped it.
      const ended = error !== refusal && !alive(run)
      if (pending === run) cancel(true)
      if (run !== current) run.end()
      if (!ended) quietly(error)
    } finally {
      options.signal?.removeEventListener('abort', leave)
    }
  }

  async function add(songs: Song[], where: 'next' | 'end') {
    if (songs.length === 0) return
    if (pending) return void pending.added.push({ songs, where })
    if (current.queue.length === 0) return play(songs)
    const run = current
    const session = await signedIn(run).catch((error: unknown) => Promise.reject(alive(run) ? error : over))
    const { loaded, inserting } = act(run, () => {
      const list = enter(songs)
      const index = place(run, list, where, currentId)
      void measure(run, list, session)
      const handed = tracks(run, list, session)
      publish()
      const added = list.map((entry) => entry.id)
      return { loaded: handed, inserting: change(run, (ids) => [...ids.slice(0, index), ...added, ...ids.slice(index)], engine.insert(handed, index)) }
    })
    await inserting
    handOver(run, loaded)
  }

  async function remove(id: string) {
    const run = current
    const entry = run.queue.find((item) => item.id === id)
    if (!entry) return
    if (run.queue.length === 1) return empty()
    const changing = change(run, (ids) => ids.filter((item) => item !== id), engine.remove([id]))
    run.leaving.set(id, entry)
    run.queue = run.queue.filter((item) => item.id !== id)
    run.unshuffled = run.unshuffled?.filter((item) => item.id !== id) ?? null
    prune(run)
    publish()
    await changing.finally(() => run.leaving.delete(id))
    act(run, level)
  }

  async function move(from: number, to: number) {
    const run = current
    const queue = [...run.queue]
    const [entry] = queue.splice(from, 1)
    if (!entry) return
    queue.splice(to, 0, entry)
    const order = queue.map((item) => item.id)
    const changing = change(run, arranged(order), engine.arrange(order))
    run.queue = queue
    publish()
    await changing
    act(run, level)
  }

  // The current song stays where it is and keeps playing; on shuffles what follows it, off restores the order around it.
  async function setShuffle(on: boolean) {
    const run = current
    if (on === run.shuffle) return
    const { queue, index } = snapshot
    const order = on ? [...queue.slice(0, index + 1), ...shuffled(queue.slice(index + 1))] : (run.unshuffled ?? queue)
    const before = { unshuffled: run.unshuffled, shuffle: run.shuffle }
    const ids = order.map((entry) => entry.id)
    const changing = order.length > 0 ? change(run, arranged(ids), engine.arrange(ids), () => Object.assign(run, before)) : Promise.resolve()
    run.queue = order
    run.unshuffled = on ? queue : null
    run.shuffle = on
    publish()
    await changing
    act(run, level)
  }

  async function toggle() {
    const run = current
    if (snapshot.state === 'playing' || snapshot.state === 'buffering') return pause()
    wanted = true
    run.failures = 0
    if (!(await goBack(run)) && snapshot.state === 'ended' && run.queue.length > 0) await act(run, () => engine.skipTo(run.queue[0].id))
    await start(run)
  }

  // A row of the queue plays the song it names, also from a pause.
  async function skipTo(id: string) {
    const run = current
    wanted = true
    await act(run, () => engine.skipTo(id))
    await start(run)
  }

  // Also takes back a start still on its way and any wish to resume, such as when a film opens.
  async function pause() {
    cancel()
    wanted = false
    pausing++
    await engine.pause().finally(() => pausing--)
  }

  // Takes the queue off the engine, which a press still on its way outlives.
  const empty = () => takeOver(createRun(account, current.shuffle), null, () => engine.clear())
  async function clear() {
    cancel()
    await empty()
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
      run.renewal ??= Promise.resolve()
        .then(() => act(run, () => renew(run)))
        .finally(() => (run.renewal = null))
      if (await run.renewal) return
    } catch (error) {
      if (error === over || !alive(run)) throw over
      if (error instanceof QueueLostError) throw error
      // A song ahead can wait: the one playing may still finish, and the engine stops by itself at a song that fails.
      if (!playing) return void run.skipped.push(entry)
      const message = error instanceof ApiError ? error.message : 'Music stopped, because the Jellyfin sign-in could not be renewed.'
      await act(run, () => ((wanted = false), engine.pause()))
      // Every song that fails while the network is gone asks again; the person hears it once.
      return act(run, () => (snapshot.notice?.message === message ? undefined : note(message)))
    }
    // The server answered, so the file itself failed: an original gets one try as a conversion before it counts.
    if (!entry.converted) return convert(run, entry, position)
    act(run, () => {
      if (playing && run.failures >= failuresToStop) return note(`Music stopped, because ${failuresToStop} songs in a row could not play.`)
      if (run.queue.indexOf(entry) > snapshot.index) run.skipped.push(entry)
      else note(`“${entry.title}” could not play, so it was skipped.`)
    })
  }

  async function renew(run: Run) {
    const before = run.hold?.session
    const session = await signedIn(run, true)
    if (session.accessToken === before?.accessToken && session.serverURL === before.serverURL) return false
    await act(run, () => engine.replaceSources(sources(session, run.queue)))
    await goBack(run)
    return true
  }

  // Back to the converted song when playback was on it or went past it because it failed.
  async function convert(run: Run, entry: QueueEntry, position: number) {
    refused.add(entry.format.toLowerCase())
    const session = await signedIn(run)
    const replacing = act(run, () => {
      const change = (item: QueueEntry) => (item.format === entry.format && !item.converted ? { ...item, converted: true } : item)
      const before = run.queue
      run.queue = run.queue.map(change)
      run.unshuffled = run.unshuffled?.map(change) ?? null
      const changed = run.queue.filter((item, index) => item !== before[index])
      publish()
      return changed.length > 0 ? engine.replaceSources(sources(session, changed)) : undefined
    })
    await replacing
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
    await act(run, () => (reports.returning(id), engine.skipTo(id)))
    if (position > 0) await act(run, () => engine.seek(position))
    await start(run)
  }

  // A failed song ahead is told about once playback passes where it was.
  const announce = (index: number) => {
    const run = current
    const passed = run.skipped.filter((entry) => run.queue.indexOf(entry) < index)
    if (passed.length === 0) return
    run.skipped = run.skipped.filter((entry) => !passed.includes(entry))
    note(passed.length === 1 ? `“${passed[0].title}” could not play, so it was skipped.` : `${passed.length} songs could not play, so they were skipped.`)
  }

  // A new account from the connection. One that ends by itself, because Jellyfin named another user under the same connection,
  // is replaced in the same step, and its music ends.
  function adopt() {
    const next = connection?.() ?? null
    account = next
    next?.signal.addEventListener('abort', () => {
      if (account !== next) return
      adopt()
      void clear().catch(() => undefined)
      note('Your Jellyfin account changed, so the music stopped.')
    })
  }

  const reports = createMusicReports((id) => {
    for (const run of [current, ...outgoing]) {
      const entry = run.queue.find((item) => item.id === id) ?? run.leaving.get(id)
      if (entry) return { ...entry, hold: run.hold ?? { session: null } }
    }
  }, fetcher)

  // The engine's own events, taken only for the queue on it: what it plays, whether it plays, how far, and what failed.
  const begin = () => {
    const stops = [
      engine.subscribe(reports),
      engine.subscribe({
        onTrack: (id) => {
          engineOn = id
          if (id === currentId || !current.queue.some((entry) => entry.id === id)) return
          currentId = id
          setProgress({ position: 0, duration: current.queue.find((entry) => entry.id === id)?.duration ?? 0 })
          publish()
          announce(snapshot.index)
        },
        // Nothing asked for before starts through the speaker afterwards, not a renewal and not a press still on its way.
        onSilenced: () => {
          wanted = false
          cancel()
        },
        onState: (state) => {
          if (state === 'playing' && pausing === 0) wanted = true
          if (state === 'idle' && current.queue.length > 0) return void lost(current)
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
        onError: (id) => {
          const run = current
          void failed(run, id).catch((error: unknown) => (error === over ? undefined : error instanceof QueueLostError ? lost(run) : note('Music stopped, because a song could not play.')))
        },
        onFavourite: (id, on) => {
          const entry = current.queue.find((item) => item.id === id)
          if (!entry) return
          current.hearts.set(id, on)
          favourite?.(entry.itemId, on)
        },
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }

  return {
    start: begin,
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
      seek: control((seconds: number) => act(current, () => engine.seek(seconds))),
      skipTo: control(skipTo),
      move: control(move),
      remove: control(remove),
      clear: control(clear),
      setRepeat: control(async (mode: RepeatMode) => (publish({ repeat: mode }), engine.setRepeat(mode))),
      setShuffle: control(setShuffle),
      dismissNotice: () => publish({ notice: null }),
    },
  }
}
