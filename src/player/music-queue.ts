import { ApiError } from '@/api/client'
import { artworkURL, audioItems, audioSource, playsOriginal, type AudioItem, type JellyfinSession } from '@/api/jellyfin'
import { otherPerson, type Account, type Hold } from '@/player/account'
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
// What the first request under a new sign-in must not meet before its addresses go to the engine: a proxy's sign-in page
// redirects, and an address that carried the token there would leak it.
const unreachable = (error: unknown) => error instanceof ApiError && (error.kind === 'network' || error.kind === 'redirected' || error.kind === 'unauthorized')

// The queue the app shows, kept in step with the engine's. It holds the Jellyfin sign-in only while something is queued.
export function createMusicQueue({ engine, random = Math.random, fetcher = fetch, reading, favourite }: Dependencies) {
  // The person music plays for, and the sign-in held for this queue; a cleared queue lets it go and takes a new one, which
  // asks again about an unencrypted address. A song's reports keep the hold it began under, for its closing report.
  let account: Account | null = null
  let hold: Hold | null = null
  let snapshot: MusicSnapshot = { queue: [], index: -1, current: null, state: 'idle', shuffle: false, repeat: 'off', notice: null }
  let progress: MusicProgress = { position: 0, duration: 0 }
  const listeners = new Set<() => void>()
  const progressListeners = new Set<() => void>()
  // The order before shuffling, while shuffle is on.
  let unshuffled: QueueEntry[] | null = null
  let currentId: string | null = null
  // The first song that failed and where it had got to, until music plays from there on; the failures in a row of the song
  // playing; the one renewal every failure waits for; and failed songs ahead, told about when playback passes them.
  let stranded: { id: string; position: number } | null = null
  let failures = 0
  let renewal: Promise<boolean> | null = null
  let skipped: QueueEntry[] = []
  // Bumped when a queue is replaced or cleared, so work that waited for a sign-in does not land in another queue.
  let generation = 0
  // The press waiting to start, and the queue playing: aborting either stops the requests begun for it.
  let starting: AbortController | null = null
  let scope = new AbortController()
  // The last sign-in whose first request to Jellyfin was answered, so its addresses may go to the engine.
  let verified: JellyfinSession | null = null
  // Entry ids name Jellyfin conversions, so they stay unique across launches.
  const launch = `${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`
  let entries = 0
  // Jellyfin's songs and albums by id, as fetched for the queue (the person's favourites are in them too), and the volume each
  // queued entry was handed to the engine with.
  const items = new Map<string, AudioItem>()
  const handed = new Map<string, number | undefined>()
  // Favourites by Jellyfin item, and what the engine shows for each queued entry.
  let favourites: Record<string, boolean | undefined> = {}
  const hearts = new Map<string, boolean>()
  let notices = 0

  const publish = (change: Partial<MusicSnapshot>) => {
    const next = { ...snapshot, ...change }
    const index = next.queue.findIndex((entry) => entry.id === currentId)
    snapshot = { ...next, index, current: next.queue[index] ?? null }
    listeners.forEach((listener) => listener())
  }
  const setProgress = (next: MusicProgress) => {
    progress = next
    progressListeners.forEach((listener) => listener())
  }
  const note = (message: string) => publish({ notice: { id: ++notices, message } })

  const jellyfin = async (fresh = false, from = hold) => {
    if (!from) throw new ApiError('unauthorized', 'Connect to your server to play music.')
    return from.signedIn(fresh)
  }
  const cancelStart = () => {
    starting?.abort()
    starting = null
  }
  const rehold = (next: Account | null) => {
    cancelStart()
    hold?.release()
    account = next
    hold = next?.hold() ?? null
  }

  // queue is where the songs will stand, which decides between their album's gain and their own.
  const tracks = (list: QueueEntry[], signedIn: JellyfinSession, queue: QueueEntry[], shuffle: boolean) => {
    const levels = volumes(queue, shuffle, items)
    return list.map(
      (entry): MusicTrack => ({
        id: entry.id,
        title: entry.title,
        artist: entry.artist,
        album: entry.album,
        duration: entry.duration,
        source: audioSource(signedIn, entry, entry.id),
        format: entry.converted ? undefined : entry.format,
        artworkURL: artworkURL(signedIn, entry.albumItemId),
        volume: levels[entry.id],
      }),
    )
  }

  // Songs in batches from the first to play, each stored with its albums at once, so no song plays with its own gain while its
  // album's is on the way. answered settles once the first songs have answered, and rejects when that answer says the sign-in
  // cannot reach Jellyfin; with verify it asks even when every song is known. done settles once their albums are in too.
  // Nothing is asked or kept once signal aborts or the account ends; a batch that fails leaves its songs unchanged.
  function measure(list: QueueEntry[], signedIn: JellyfinSession, signal: AbortSignal, verify = false) {
    const ended = account?.signal
    const live = () => !signal.aborted && !ended?.aborted
    const ids = [...new Set(list.map((entry) => entry.itemId))].filter((id) => !items.has(id))
    if (verify && ids.length === 0 && list[0]) ids.push(list[0].itemId)
    const ask = (some: string[]) => (live() ? audioItems(signedIn, some, signal, fetcher) : Promise.resolve([]))
    const store = async (songs: AudioItem[], heard?: (found: AudioItem[]) => void) => {
      const albums = [...new Set(songs.flatMap((song) => (song.AlbumId && !items.has(song.AlbumId) ? [song.AlbumId] : [])))]
      const found = [...songs, ...(albums.length ? await ask(albums) : [])]
      if (!live()) return
      found.forEach((item) => items.set(item.Id, item))
      heard?.(found)
      level()
    }
    const later = async (some: string[]) => {
      const heard = live() ? reading?.() : undefined
      await store(await ask(some), heard)
    }
    const heard = ids.length && live() ? reading?.() : undefined
    const first = ids.length ? ask(ids.slice(0, batch)) : Promise.resolve([])
    const done = first.then((songs) => store(songs, heard))
    let chain = done
    for (let i = batch; i < ids.length; i += batch) chain = chain.catch(() => undefined).then(() => later(ids.slice(i, i + batch)))
    chain.catch(() => undefined)
    const answered = first.then(
      () => undefined,
      (error: unknown) => {
        if (unreachable(error)) throw error
      },
    )
    return { answered, done: done.catch(() => undefined) }
  }

  // Hands the engine each volume that changed. The playing song keeps the one it started with, so rearranging the queue
  // around it never moves it; only a measurement that arrives after it started reaches it.
  function level() {
    const changed: Record<string, number> = {}
    for (const [id, volume] of Object.entries(volumes(snapshot.queue, snapshot.shuffle, items))) {
      const was = handed.get(id)
      if (!handed.has(id) || volume === was || (id === currentId && was !== undefined)) continue
      handed.set(id, volume)
      // A volume no longer known, such as an album's after shuffling, plays unchanged again.
      changed[id] = volume ?? 1
    }
    if (Object.keys(changed).length) engine.setVolumes(changed).catch(() => undefined)
  }
  // Hands the engine each queued entry's favourite that changed, for the lock screen.
  function heart() {
    const changed: Record<string, boolean> = {}
    for (const entry of snapshot.queue) {
      const on = favourites[entry.itemId] ?? false
      if (hearts.get(entry.id) === on || (!hearts.has(entry.id) && !on)) continue
      changed[entry.id] = on
      hearts.set(entry.id, on)
    }
    if (Object.keys(changed).length) engine.setFavourites(changed).catch(() => undefined)
  }
  // Forgets what belonged to songs no longer queued.
  function prune() {
    const ids = new Set(snapshot.queue.map((entry) => entry.id))
    for (const map of [handed, hearts]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id)
    const songs = new Set(snapshot.queue.map((entry) => entry.itemId))
    const albums = new Set([...songs].map((id) => items.get(id)?.AlbumId))
    for (const id of items.keys()) if (!songs.has(id) && !albums.has(id)) items.delete(id)
    skipped = skipped.filter((entry) => ids.has(entry.id))
  }
  const handOver = (loaded: MusicTrack[]) => {
    loaded.forEach((track) => handed.set(track.id, track.volume))
    level()
    heart()
  }
  const enter = (songs: Song[]) => songs.map((song): QueueEntry => ({ ...song, id: `${launch}-${++entries}`, converted: !playsOriginal(song.format) || refused.has(song.format.toLowerCase()) }))
  const shuffled = <T>(list: T[]) => {
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
    }
    return copy
  }

  function reset() {
    generation++
    scope.abort()
    scope = new AbortController()
    rehold(account)
    items.clear()
    handed.clear()
    hearts.clear()
    unshuffled = null
    currentId = null
    stranded = null
    failures = 0
    skipped = []
    setProgress({ position: 0, duration: 0 })
    publish({ queue: [], state: 'idle', notice: null })
  }

  // Controls report a refusal instead of throwing into a press handler.
  const control =
    <A extends unknown[]>(work: (...args: A) => Promise<unknown>) =>
    (...args: A) =>
      work(...args).then(
        () => undefined,
        () => note('Music did not respond. Try again.'),
      )

  // The start is the person's from the press, before any lookup: songs may be a function that loads them, and a later play,
  // clear, account change or pause, or the caller's signal, cancels it, quietly. A new sign-in's first request to Jellyfin must
  // answer before its addresses go to the engine; only album gains may come late. Shuffle without an index starts anywhere;
  // leaving shuffle out keeps the current setting. Rejects with an ApiError when the sign-in fails, such as when Jellyfin needs
  // the password, or cannot reach Jellyfin, and then leaves the queue as it was.
  async function play(songs: Song[] | (() => Promise<Song[]>), options: { index?: number; shuffle?: boolean; signal?: AbortSignal } = {}) {
    cancelStart()
    const mine = (starting = new AbortController())
    const leave = () => mine.abort()
    options.signal?.addEventListener('abort', leave)
    if (options.signal?.aborted) mine.abort()
    const from = hold
    try {
      const chosen = typeof songs === 'function' ? await songs() : songs
      if (mine.signal.aborted || chosen.length === 0) return
      const shuffle = options.shuffle ?? snapshot.shuffle
      const list = enter(chosen)
      const first = list[options.index ?? (shuffle ? Math.floor(random() * list.length) : 0)] ?? list[0]
      const order = shuffle ? [first, ...shuffled(list.filter((entry) => entry !== first))] : list
      const signedIn = await jellyfin(false, from)
      if (mine.signal.aborted) return
      const start = order.indexOf(first)
      const fresh = signedIn !== verified
      const { answered, done } = measure([...order.slice(start), ...order.slice(0, start)], signedIn, mine.signal, fresh)
      if (fresh) await answered
      if (mine.signal.aborted) return
      verified = signedIn
      await Promise.race([done, wait(loudnessWait)])
      if (mine.signal.aborted) return
      options.signal?.removeEventListener('abort', leave)
      starting = null
      generation++
      scope.abort()
      scope = mine
      const loaded = tracks(order, signedIn, order, shuffle)
      unshuffled = shuffle ? list : null
      currentId = first.id
      stranded = null
      failures = 0
      skipped = []
      setProgress({ position: 0, duration: first.duration })
      publish({ queue: order, shuffle, state: 'buffering', notice: null })
      prune()
      await engine.load(loaded, { index: start })
      handOver(loaded)
    } catch (error) {
      if (!mine.signal.aborted) throw error
    } finally {
      options.signal?.removeEventListener('abort', leave)
      if (starting === mine) starting = null
    }
  }

  // Additions are not shuffled: they go where they were asked for, in the shuffled order and in the order shuffle returns to.
  async function add(songs: Song[], where: 'next' | 'end') {
    if (songs.length === 0) return
    if (snapshot.queue.length === 0) return play(songs)
    const list = enter(songs)
    const at = generation
    const signedIn = await jellyfin()
    if (at !== generation) return
    measure(list, signedIn, scope.signal).answered.catch(() => undefined)
    const place = (queue: QueueEntry[]) => (where === 'next' ? queue.findIndex((entry) => entry.id === currentId) + 1 : queue.length)
    const insert = (queue: QueueEntry[], index: number) => [...queue.slice(0, index), ...list, ...queue.slice(index)]
    if (unshuffled) unshuffled = insert(unshuffled, place(unshuffled))
    const index = place(snapshot.queue)
    const queue = insert(snapshot.queue, index)
    const loaded = tracks(list, signedIn, queue, snapshot.shuffle)
    publish({ queue })
    await engine.insert(loaded, index)
    handOver(loaded)
  }

  async function remove(id: string) {
    if (snapshot.queue.every((entry) => entry.id === id)) return clear()
    unshuffled = unshuffled?.filter((entry) => entry.id !== id) ?? null
    publish({ queue: snapshot.queue.filter((entry) => entry.id !== id) })
    prune()
    await engine.remove([id])
    level()
  }

  async function move(from: number, to: number) {
    const queue = [...snapshot.queue]
    const [entry] = queue.splice(from, 1)
    if (!entry) return
    queue.splice(to, 0, entry)
    publish({ queue })
    await engine.arrange(queue.map((item) => item.id))
    level()
  }

  // The current song stays where it is and keeps playing; on shuffles what follows it, off restores the order around it.
  async function setShuffle(on: boolean) {
    if (on === snapshot.shuffle) return
    const { queue, index } = snapshot
    const order = on ? [...queue.slice(0, index + 1), ...shuffled(queue.slice(index + 1))] : (unshuffled ?? queue)
    unshuffled = on ? queue : null
    publish({ queue: order, shuffle: on })
    if (order.length > 0) await engine.arrange(order.map((entry) => entry.id))
    level()
  }

  async function toggle() {
    const { state, queue } = snapshot
    if (state === 'playing' || state === 'buffering') return pause()
    failures = 0
    if (!(await goBack()) && state === 'ended' && queue.length > 0) await engine.skipTo(queue[0].id)
    await engine.play()
  }

  async function setRepeat(mode: RepeatMode) {
    publish({ repeat: mode })
    await engine.setRepeat(mode)
  }

  // Also cancels a start still on its way, such as music still signing in when a film opens.
  async function pause() {
    cancelStart()
    await engine.pause()
  }

  async function clear() {
    reset()
    await engine.clear()
  }

  // The engine has already gone on by itself. A failure asks for the sign-in again; the server returns the same token while it
  // still works, so only a new one means it had expired, and then the queue gets new addresses and goes back to where it was.
  async function failed(id: string) {
    const entry = snapshot.queue.find((item) => item.id === id)
    const from = hold
    if (!entry || !from) return
    const at = generation
    const playing = id === currentId
    const position = playing ? progress.position : 0
    stranded ??= { id, position }
    // Only a song already converted is lost; an original still has its conversion to try.
    if (playing && entry.converted) failures++
    try {
      renewal ??= renew(from).finally(() => (renewal = null))
      if (await renewal) return
    } catch (error) {
      if (at !== generation) return
      // Constellarr now hands this account another Jellyfin user's sign-in: that is a change of account, so the music of the
      // last one ends, and the playing song's report closes under the sign-in it began with.
      if (otherPerson(error)) {
        await clear()
        return note((error as ApiError).message)
      }
      // A song ahead can wait: the one playing may still finish, and the engine stops by itself at a song that fails.
      if (!playing) return void skipped.push(entry)
      await engine.pause()
      const message = error instanceof ApiError ? error.message : 'Music stopped, because the Jellyfin sign-in could not be renewed.'
      // Every song that fails while the network is gone asks again; the person hears it once.
      return snapshot.notice?.message === message ? undefined : note(message)
    }
    if (at !== generation) return
    // The server answered, so the file itself failed: an original gets one try as a conversion before it counts.
    if (!entry.converted) return convert(entry, position)
    if (playing && failures >= failuresToStop) return note(`Music stopped, because ${failuresToStop} songs in a row could not play.`)
    if (snapshot.queue.findIndex((item) => item.id === id) > snapshot.index) skipped.push(entry)
    else note(`“${entry.title}” could not play, so it was skipped.`)
  }

  async function renew(from: Hold) {
    const at = generation
    const before = from.session
    const signedIn = await from.signedIn(true)
    if (at !== generation || (signedIn.accessToken === before?.accessToken && signedIn.serverURL === before.serverURL)) return false
    // A new token or address answers Jellyfin once before its addresses go to the engine, so a proxy's sign-in page stops the music.
    await measure(snapshot.queue.slice(Math.max(0, snapshot.index)), signedIn, scope.signal, true).answered
    if (at !== generation) return false
    verified = signedIn
    await engine.replaceSources(Object.fromEntries(snapshot.queue.map((item) => [item.id, audioSource(signedIn, item, item.id)])))
    if (await goBack()) await engine.play()
    return true
  }

  // Back to the converted song when playback was on it or went past it because it failed.
  async function convert(entry: QueueEntry, position: number) {
    const { format } = entry
    refused.add(format.toLowerCase())
    const at = generation
    const signedIn = await jellyfin()
    if (at !== generation) return
    const change = (item: QueueEntry) => (item.format === format && !item.converted ? { ...item, converted: true } : item)
    const queue = snapshot.queue.map(change)
    unshuffled = unshuffled?.map(change) ?? null
    const changed = queue.filter((item, index) => item !== snapshot.queue[index])
    publish({ queue })
    if (changed.length > 0) await engine.replaceSources(Object.fromEntries(changed.map((item) => [item.id, audioSource(signedIn, item, item.id)])))
    if (snapshot.queue.findIndex((item) => item.id === entry.id) > snapshot.index && snapshot.state !== 'ended') return
    if (stranded?.id === entry.id) stranded = null
    await engine.skipTo(entry.id)
    if (position > 0) await engine.seek(position)
    await engine.play()
  }

  // Back to the first song that failed, where it had got to, when playback was on it, has gone past it, or ended; a song
  // still ahead plays in its turn.
  async function goBack() {
    const back = stranded
    const at = back ? snapshot.queue.findIndex((item) => item.id === back.id) : -1
    if (!back || at === -1 || (at > snapshot.index && snapshot.state !== 'ended')) return false
    stranded = null
    await engine.skipTo(back.id)
    if (back.position > 0) await engine.seek(back.position)
    return true
  }

  // A failed song ahead is told about once playback passes where it was.
  const announce = (index: number) => {
    const passed = skipped.filter((entry) => snapshot.queue.indexOf(entry) < index)
    if (passed.length === 0) return
    skipped = skipped.filter((entry) => !passed.includes(entry))
    note(passed.length === 1 ? `“${passed[0].title}” could not play, so it was skipped.` : `${passed.length} songs could not play, so they were skipped.`)
  }

  // The engine's own events: where it is, whether it plays, how far, and what failed.
  const start = () => {
    const listen = (id: string) => {
      const entry = snapshot.queue.find((item) => item.id === id)
      return entry && { ...entry, hold: hold ?? { session: null } }
    }
    const stopReports = engine.subscribe(createMusicReports(listen, fetcher))
    const stop = engine.subscribe({
      onTrack: (id) => {
        if (id === null) return reset()
        if (id === currentId) return
        currentId = id
        setProgress({ position: 0, duration: snapshot.queue.find((entry) => entry.id === id)?.duration ?? 0 })
        publish({})
        announce(snapshot.index)
      },
      onState: (state) => {
        publish({ state })
        if (state === 'ended') announce(Infinity)
      },
      onProgress: (position, duration) => {
        // Music that plays ends a run of failures, and from the first song that failed on there is nothing to go back to.
        if (position > 0) {
          failures = 0
          // While a renewal is under way, the song that failed stays the one to go back to.
          if (stranded && !renewal && snapshot.queue.findIndex((item) => item.id === stranded?.id) <= snapshot.index) stranded = null
        }
        setProgress({ position, duration })
      },
      onError: (id) => void failed(id).catch(() => note('Music stopped, because a song could not play.')),
      onFavourite: (id, on) => {
        const entry = snapshot.queue.find((item) => item.id === id)
        if (!entry) return
        hearts.set(id, on)
        favourite?.(entry.itemId, on)
      },
    })
    return () => {
      stopReports()
      stop()
    }
  }

  return {
    start,
    // The person the queue plays for; null while signed out. Clearing the last one's music, and ending the account, are the caller's.
    connect: rehold,
    account: () => account,
    // The sign-in the queue holds while music is queued, so other Jellyfin requests need not ask for one.
    signedIn: () => hold?.session ?? null,
    // Favourites by Jellyfin item, as every heart in the app shows them.
    setFavourites: (next: Record<string, boolean | undefined>) => {
      favourites = next
      heart()
    },
    note,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getProgress: () => progress,
    subscribeProgress: (listener: () => void) => {
      progressListeners.add(listener)
      return () => void progressListeners.delete(listener)
    },
    actions: {
      play,
      playNext: (songs: Song[]) => add(songs, 'next'),
      addToQueue: (songs: Song[]) => add(songs, 'end'),
      toggle: control(toggle),
      pause: control(pause),
      next: control(() => engine.next()),
      previous: control(() => engine.previous()),
      seek: control((seconds: number) => engine.seek(seconds)),
      skipTo: control((id: string) => engine.skipTo(id)),
      move: control(move),
      remove: control(remove),
      clear: control(clear),
      setRepeat: control(setRepeat),
      setShuffle: control(setShuffle),
      dismissNotice: () => publish({ notice: null }),
    },
  }
}
