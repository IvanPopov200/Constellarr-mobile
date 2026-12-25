import { ApiError } from '@/api/client'
import { artworkURL, audioSource, playsOriginal, unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'
import type { MusicEngine, MusicState, MusicTrack, RepeatMode } from '@/player/music-engine'
import { createMusicReports, type Account } from '@/player/music-reports'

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

// The account's Jellyfin sign-in from Constellarr; each call gets a fresh one.
export type SignIn = () => Promise<JellyfinSession>

type Dependencies = {
  engine: MusicEngine
  // Whether the token may go to this address; asked once per queue, and again only if the address changes.
  mayReach: (serverURL: string) => Promise<boolean>
  random?: () => number
  fetcher?: typeof fetch
}

export type MusicQueue = ReturnType<typeof createMusicQueue>

const failuresToStop = 3

// The queue the app shows, kept in step with the engine's. It holds the Jellyfin sign-in only while something is queued.
export function createMusicQueue({ engine, mayReach, random = Math.random, fetcher = fetch }: Dependencies) {
  let signIn: SignIn | null = null
  let snapshot: MusicSnapshot = { queue: [], index: -1, current: null, state: 'idle', shuffle: false, repeat: 'off', notice: null }
  let progress: MusicProgress = { position: 0, duration: 0 }
  const listeners = new Set<() => void>()
  const progressListeners = new Set<() => void>()
  // The order before shuffling, while shuffle is on.
  let unshuffled: QueueEntry[] | null = null
  let currentId: string | null = null
  let session: Promise<JellyfinSession> | null = null
  // What reports sign in with; a song that began under it keeps it, so its stop still goes out after the queue is cleared.
  let account: Account = { session: null }
  let approved: string | null = null
  // The entry that already had a fresh sign-in for its failure, the failures in a row, and whether the queue skipped past one.
  let renewedFor: string | null = null
  let failures = 0
  let skipping = false
  // Bumped by play and clear, so work that waited for a sign-in does not land in a queue that has since been replaced.
  let generation = 0
  // Entry ids name Jellyfin conversions, so they stay unique across launches.
  const launch = `${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`
  let entries = 0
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

  function jellyfin(fresh = false) {
    if (session && !fresh) return session
    const into = account
    const pending = (async () => {
      if (!signIn) throw new ApiError('unauthorized', 'Connect to your server to play music.')
      const next = await signIn()
      if (next.serverURL !== approved && !(await mayReach(next.serverURL))) throw unencryptedRefused()
      approved = next.serverURL
      into.session = next
      return next
    })()
    session = pending
    pending.catch(() => session === pending && (session = null))
    return pending
  }

  const track = (entry: QueueEntry, signedIn: JellyfinSession): MusicTrack => ({
    id: entry.id,
    title: entry.title,
    artist: entry.artist,
    album: entry.album,
    duration: entry.duration,
    source: audioSource(signedIn, entry, entry.id),
    artworkURL: artworkURL(signedIn, entry.itemId),
  })
  const tracks = async (list: QueueEntry[]) => {
    const signedIn = await jellyfin()
    return list.map((entry) => track(entry, signedIn))
  }
  const enter = (songs: Song[]) => songs.map((song): QueueEntry => ({ ...song, id: `${launch}-${++entries}`, converted: !playsOriginal(song.format) }))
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
    session = null
    account = { session: null }
    approved = null
    unshuffled = null
    currentId = null
    renewedFor = null
    failures = 0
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

  // Shuffle without an index starts anywhere; leaving shuffle out keeps the current setting. Rejects with an ApiError when
  // the sign-in fails, such as when Jellyfin needs the password, and then leaves the queue as it was.
  async function play(songs: Song[], options: { index?: number; shuffle?: boolean } = {}) {
    if (songs.length === 0) return
    const shuffle = options.shuffle ?? snapshot.shuffle
    const list = enter(songs)
    const first = list[options.index ?? (shuffle ? Math.floor(random() * list.length) : 0)] ?? list[0]
    const order = shuffle ? [first, ...shuffled(list.filter((entry) => entry !== first))] : list
    const at = ++generation
    const loaded = await tracks(order)
    if (at !== generation) return
    unshuffled = shuffle ? list : null
    currentId = first.id
    renewedFor = null
    failures = 0
    setProgress({ position: 0, duration: first.duration })
    publish({ queue: order, shuffle, state: 'buffering', notice: null })
    await engine.load(loaded, { index: order.indexOf(first) })
  }

  // Additions are not shuffled: they go where they were asked for, in the shuffled order and in the order shuffle returns to.
  async function add(songs: Song[], where: 'next' | 'end') {
    if (songs.length === 0) return
    if (snapshot.queue.length === 0) return play(songs)
    const list = enter(songs)
    const at = generation
    const loaded = await tracks(list)
    if (at !== generation) return
    const place = (queue: QueueEntry[]) => (where === 'next' ? queue.findIndex((entry) => entry.id === currentId) + 1 : queue.length)
    const insert = (queue: QueueEntry[], index: number) => [...queue.slice(0, index), ...list, ...queue.slice(index)]
    if (unshuffled) unshuffled = insert(unshuffled, place(unshuffled))
    const index = place(snapshot.queue)
    publish({ queue: insert(snapshot.queue, index) })
    await engine.insert(loaded, index)
  }

  async function remove(id: string) {
    if (snapshot.queue.every((entry) => entry.id === id)) return clear()
    unshuffled = unshuffled?.filter((entry) => entry.id !== id) ?? null
    publish({ queue: snapshot.queue.filter((entry) => entry.id !== id) })
    await engine.remove([id])
  }

  async function move(from: number, to: number) {
    const queue = [...snapshot.queue]
    const [entry] = queue.splice(from, 1)
    if (!entry) return
    queue.splice(to, 0, entry)
    publish({ queue })
    await engine.arrange(queue.map((item) => item.id))
  }

  // The current song stays where it is and keeps playing; on shuffles what follows it, off restores the order around it.
  async function setShuffle(on: boolean) {
    if (on === snapshot.shuffle) return
    const { queue, index } = snapshot
    const order = on ? [...queue.slice(0, index + 1), ...shuffled(queue.slice(index + 1))] : (unshuffled ?? queue)
    unshuffled = on ? queue : null
    publish({ queue: order, shuffle: on })
    if (order.length > 0) await engine.arrange(order.map((entry) => entry.id))
  }

  async function toggle() {
    const { state, queue } = snapshot
    if (state === 'playing' || state === 'buffering') return engine.pause()
    if (state === 'ended' && queue.length > 0) await engine.skipTo(queue[0].id)
    failures = 0
    await engine.play()
  }

  async function setRepeat(mode: RepeatMode) {
    publish({ repeat: mode })
    await engine.setRepeat(mode)
  }

  async function clear() {
    reset()
    await engine.clear()
  }

  // A failure first gets a fresh sign-in, since an expired one fails every song, and the engine starts the song again where it
  // was. A song that still fails is skipped; failuresToStop in a row stop playback instead of racing through the queue.
  async function failed(id: string) {
    const entry = snapshot.queue.find((item) => item.id === id)
    if (!entry) return
    const at = generation
    if (renewedFor !== id) {
      renewedFor = id
      try {
        const signedIn = await jellyfin(true)
        if (at !== generation) return
        await engine.replaceSources(Object.fromEntries(snapshot.queue.map((item) => [item.id, audioSource(signedIn, item, item.id)])))
      } catch (error) {
        if (at !== generation) return
        await engine.pause()
        note(error instanceof ApiError ? error.message : 'Music stopped, because the Jellyfin sign-in could not be renewed.')
      }
      return
    }
    failures++
    if (failures >= failuresToStop) {
      await engine.pause()
      return note(`Music stopped, because ${failuresToStop} songs in a row could not play.`)
    }
    note(`“${entry.title}” could not play, so it was skipped.`)
    if (snapshot.queue.at(-1)?.id === id && snapshot.repeat === 'off') return engine.pause()
    skipping = true
    await engine.next()
  }

  // The engine's own events: where it is, whether it plays, how far, and what failed.
  const start = () => {
    const listen = (id: string) => {
      const entry = snapshot.queue.find((item) => item.id === id)
      return entry && { ...entry, account }
    }
    const stopReports = engine.subscribe(createMusicReports(listen, fetcher))
    const stop = engine.subscribe({
      onTrack: (id) => {
        if (id === null) return reset()
        if (id === currentId) return
        // A song reached by skipping a failure does not end the run of failures; any other move does.
        if (!skipping) failures = 0
        skipping = false
        renewedFor = null
        currentId = id
        setProgress({ position: 0, duration: snapshot.queue.find((entry) => entry.id === id)?.duration ?? 0 })
        publish({})
      },
      onState: (state) => publish({ state }),
      onProgress: (position, duration) => setProgress({ position, duration }),
      onError: (id) => void failed(id).catch(() => note('Music stopped, because a song could not play.')),
    })
    return () => {
      stopReports()
      stop()
    }
  }

  return {
    start,
    // The connection the queue signs in through; null while signed out. Clearing the last one's music is the caller's.
    connect: (next: SignIn | null) => void (signIn = next),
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
      pause: control(() => engine.pause()),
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
