import { Platform } from 'react-native'
import { PlayerQueue, TrackPlayer, type RepeatMode as NitroRepeat, type TrackItem } from 'react-native-nitro-player'

import { QueueLostError, type MusicEngine, type MusicEvents, type MusicState, type MusicTrack, type RepeatMode } from '@/player/music-engine'
import { redact } from '@/player/redact'

// key is the library's id for the entry: the queue id, until a failed track returns under a fresh one.
type Entry = MusicTrack & { key: string; favourite?: boolean }

const repeats: Record<RepeatMode, NitroRepeat> = { off: 'off', all: 'Playlist', one: 'track' }

const listeners = new Set<MusicEvents>()
const each = (send: (events: MusicEvents) => void) => listeners.forEach(send)

let playlist: string | null = null
let queue: Entry[] = []
let current: string | null = null
// The track playback is on, when it failed; the failures in a row of the track playback was on; and the failures already told.
let failed: string | null = null
let failures = 0
let reported = new Set<string>()
// Null while a load has yet to tell where it ended, so that is reported even when it is what was reported before.
let state: MusicState | null = 'idle'
let over = false
let generation = 0
// The player's volume, 0 to 1, and the one it is set or fading to.
let level = 1
let aim = 1
let fading: ReturnType<typeof setInterval> | undefined
const fadeTime = 1500

const item = ({ key, title, artist, album, duration, source, artworkURL, format }: Entry): TrackItem => ({
  id: key,
  title,
  artist,
  album,
  duration,
  url: source,
  artwork: artworkURL ?? null,
  // The iOS patch checks the exact length of FLAC files, and of files whose format it is not told.
  ...(format === undefined ? {} : { extraPayload: { format: format.toLowerCase() } }),
})

// Songs taken out stay known until the library confirms, since it may still play one meanwhile.
const leaving = new Map<string, Entry>()
const entry = (key: string) => queue.find((e) => e.key === key) ?? leaving.get(key)

// One favourite toggle beside the system's controls: a heart in Android's notification and lock screen, and the system's like
// command on iOS, which iOS 27 draws as a star on the Lock Screen and in Control Center. Its state is kept per track.
const favourite = 'favourite'
TrackPlayer.configure({
  notificationButtons: {
    android: [{ id: favourite, title: 'Favourite', icon: 'heart', activeIcon: 'heart_filled' }],
    ios: { lockScreen: [{ id: favourite, title: 'Favourite', command: 'like' }] },
  },
}).catch(() => undefined)
const showFavourite = ({ key, favourite: isActive = false }: Entry) => TrackPlayer.setNotificationButtonState({ buttonId: favourite, trackIds: [key], isActive })

// The library has one volume for the whole player, so each track's is set as it starts, and only when it differs, which leaves
// an album's gapless joins untouched. A fade steps evenly in decibels.
const setLevel = (target = 1, over = 0) => {
  // A track that starts finishes a fade the system held back.
  if (target === aim && (over > 0 || level === aim)) return
  aim = target
  clearInterval(fading)
  const [from, start] = [level, Date.now()]
  const step = () => {
    const done = over > 0 ? Math.min(1, (Date.now() - start) / over) : 1
    level = done === 1 ? target : from * (target / from) ** done
    if (done === 1) clearInterval(fading)
    TrackPlayer.setVolume(level * 100).catch(() => undefined)
  }
  if (over > 0) fading = setInterval(step, 50)
  else step()
}

const setState = (next: MusicState, outside = false) => {
  if (next === state) return
  state = next
  watch()
  each((events) => (outside ? events.onState?.(next, true) : events.onState?.(next)))
}
// The last pause asked for here, until the library tells of it or plays again after it. Any other pause comes from outside:
// the lock screen, unplugged headphones, a call.
let asked: { done: boolean } | null = null
const halt = () => {
  const mine = { done: false }
  asked = mine
  return TrackPlayer.pause().then(
    () => void (mine.done = true),
    (error: unknown) => {
      if (asked === mine) asked = null
      throw error
    },
  )
}
const stopFailing = () => void halt().catch(() => undefined)

// A song that neither plays nor fails, as when the server stops answering or iOS opens a file it cannot decode, counts as
// failed once the clock has stood still this long while it should play. A phone that loses signal in a lift or a tunnel
// has usually buffered well ahead, and this covers a reconnect after that; Jellyfin's first converted segment comes in seconds.
const stallLimit = 20_000
let stall: ReturnType<typeof setTimeout> | undefined
let clock = -1
const watch = () => {
  clearTimeout(stall)
  if (state === 'playing' || state === 'buffering') stall = setTimeout(stalled, stallLimit)
}
const stalled = () => {
  const id = current
  if (id === null) return
  fail(id)
  if (queue.at(-1)?.id === id) stopFailing()
  else void TrackPlayer.skipToNext().catch(() => undefined)
}

// The library saves its playlists and restores them at launch; a queue never outlives the app.
const purge = () => Promise.all(PlayerQueue.getAllPlaylists().map(({ id }) => PlayerQueue.deletePlaylist(id)))
const ready = purge().catch(() => undefined)
// Songs change with next and previous; Android otherwise adds 15-second skips to its notification.
void TrackPlayer.configure({ androidShowRemoteSkipButtons: false }).catch(() => undefined)

// Its listeners cannot be removed, so each is registered once here and fanned out to subscribers.
TrackPlayer.onChangeTrack((track, reason) => {
  const id = entry(track.id)?.id
  if (id === undefined) return
  // The iOS patch reports a track that failed this way, and moves on by itself.
  if (reason === 'error') return fail(id)
  over = false
  if (id === current) return
  const previous = current
  current = id
  if (previous !== null && later.has(previous)) applyLater(previous).catch(() => undefined)
  setLevel(entry(track.id)?.volume)
  failed = null
  clock = -1
  watch()
  each((events) => events.onTrack?.(id))
})

TrackPlayer.onPlaybackStateChange((next, reason) => {
  const paused = next === 'paused' && reason !== 'end'
  const outside = paused && asked === null && (state === 'playing' || state === 'buffering')
  if (paused || ((next === 'playing' || next === 'buffering') && asked?.done)) asked = null
  // Like a pause asked for here, it takes back every wish to play made before it.
  if (outside) pauses++
  // While a queue is being replaced, what the old one reports is no longer news.
  if (replacing > 0 && current === null) return
  // Android reports a failure as a state while still on the track that failed, then moves on by itself. On iOS the
  // library's error states can arrive after the patch has moved on, so they are left out.
  if (reason === 'error') {
    if (Platform.OS !== 'android' || current === null) return
    setState('paused')
    return fail(current)
  }
  // The library reports the end of the queue with reason end, as paused or stopped, and on iOS at times as buffering while the
  // player catches up; iOS then reports paused and buffering without one.
  if (reason === 'end') over = true
  else if (over && next !== 'playing') return
  else if (next === 'playing') over = false
  setState(queue.length === 0 ? 'idle' : reason === 'end' ? 'ended' : next === 'playing' || next === 'buffering' ? next : over ? 'ended' : 'paused', outside)
})

TrackPlayer.onPlaybackProgressChange((seconds, duration, sought) => {
  if (replacing > 0 && current === null) return
  if (seconds > 0) failures = 0
  if (seconds !== clock) watch()
  clock = seconds
  const known = Number.isFinite(duration) && duration > 0 ? duration : (queue.find((e) => e.id === current)?.duration ?? 0)
  each((events) => events.onProgress?.(seconds, known, sought === true))
})

TrackPlayer.onNotificationButtonPress((buttonId, track, { isActive }) => {
  const pressed = entry(track.id)
  if (buttonId !== favourite || !pressed) return
  pressed.favourite = isActive ?? !pressed.favourite
  each((events) => events.onFavourite?.(pressed.id, pressed.favourite ?? false))
})

// The library tells only that playback failed, never why, so the message is ours.
const fail = (id: string) => {
  if (id === current) {
    failed = id
    // Android stops by itself after three in a row; iOS would race through the rest of the queue.
    if (++failures === 3) stopFailing()
  }
  if (reported.has(id)) return
  reported.add(id)
  each((events) => events.onError?.(id, 'This song could not be played.'))
}

// Calls run one at a time in the order they were made, and a load or clear makes moot whatever was submitted before it,
// so an old queue cannot start after a sign-out cleared it. A native call that never answers holds the rest up for
// at most the deadline, and then the library's state is unknown: the queue is emptied, the late call's rest is ignored, and
// calls made for the queue that was lost are refused.
let chain: Promise<unknown> = Promise.resolve()
let epoch = 0
let lost = 0
// The epoch the last loss fell in: calls made for a queue that has replaced it since still count.
let lostIn = 0
const stale = (mine: number, was: number) => mine !== epoch || was !== lost
// Loads and clears not finished yet, and pauses so far: a pause takes back every wish to play made before it.
let replacing = 0
let pauses = 0
const deadline = 10_000
const inTime = (work: Promise<void>, missed = () => {}) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((_, reject) => (timer = setTimeout(() => (missed(), reject(new QueueLostError())), deadline)))
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}
// What the library still plays of the lost queue before it is emptied is reported, so its conversions end. A queue already
// waiting to replace the lost one is not told the engine went idle, which would clear it too.
const lose = async (mine = epoch) => {
  lost++
  lostIn = mine
  const gone = queue
  queue = []
  gone.forEach((e) => leaving.set(e.key, e))
  current = failed = playlist = null
  later.clear()
  over = false
  between = false
  if (mine === epoch) setState('idle')
  each((events) => events.onTrack?.(null))
  const emptied = halt()
    .catch(() => undefined)
    .then(empty)
    .catch(() => undefined)
  // The rest waits no longer than any call, but the lost songs stay known until the library has really let them go.
  void emptied.then(() => {
    gone.forEach((e) => leaving.delete(e.key))
    if (!gone.some((e) => e.id === current)) return
    current = null
    each((events) => events.onTrack?.(null))
  })
  await inTime(emptied).catch(() => undefined)
}
const redacted = (error: unknown) => {
  throw error instanceof QueueLostError ? error : new Error(redact(error instanceof Error ? error.message : String(error)))
}
const serial =
  <A extends unknown[]>(run: (...args: A) => Promise<void>, replaces = false) =>
  (...args: A) => {
    const [mine, was] = [replaces ? ++epoch : epoch, lost]
    if (replaces) replacing++
    const done = chain.then(() => {
      if (mine !== epoch) return
      if (!replaces && was !== lost && lostIn === epoch) throw new QueueLostError()
      let late = false
      return inTime(run(...args), () => (late = true)).catch(async (error: unknown) => {
        if (late) await lose(mine)
        throw error
      })
    })
    chain = done.catch(() => undefined)
    return done.finally(() => replaces && replacing--).catch(redacted)
  }

// A call that fails part of the way through leaves the library's queue unknown, so it is emptied and the call refused
// as lost; one that failed after its turn was lost already, or with a load or clear waiting that starts over anyway, leaves
// alone what came since.
const whole =
  <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
  async (...args: A) => {
    const [mine, was] = [epoch, lost]
    try {
      await run(...args)
    } catch (error) {
      if (error instanceof QueueLostError || stale(mine, was)) throw error
      await lose()
      throw new QueueLostError()
    }
  }

const live = () => {
  if (playlist === null) throw new QueueLostError()
  return playlist
}

// Playlists on disk carry the token, so whichever load or clear finishes last leaves none but its own. Tidying up never fails
// the call it follows: what it could not delete, the next one tries again.
const purgeOthers = async (keep: string | null) => {
  const others = await Promise.resolve().then(() => PlayerQueue.getAllPlaylists().filter(({ id }) => id !== keep)).catch(() => [])
  await Promise.allSettled(others.map(({ id }) => PlayerQueue.deletePlaylist(id)))
}

const startQueue = async (tracks: MusicTrack[], { index = 0, position: start = 0, paused = false }: Parameters<MusicEngine['load']>[1] = {}, quiet = pauses) => {
  if (tracks.length === 0) return emptyQueue()
  const [mine, was] = [epoch, lost]
  await ready
  // Paused first, so neither the old queue nor the new one's first second plays during the switch.
  await halt()
  const made = await PlayerQueue.createPlaylist('Queue')
  if (stale(mine, was)) return void PlayerQueue.deletePlaylist(made).catch(() => undefined)
  playlist = made
  queue = tracks.map((track) => ({ ...track, key: track.id }))
  state = null
  current = failed = null
  failures = 0
  reported = new Set()
  later.clear()
  over = between = false
  await PlayerQueue.addTracksToPlaylist(made, queue.map(item))
  if (stale(mine, was)) return
  // The library keeps each track's heart until told otherwise; a new queue starts from its own.
  TrackPlayer.setNotificationButtonState({ buttonId: favourite, isActive: false })
  TrackPlayer.setNotificationButtonState({ buttonId: favourite, trackIds: queue.map((e) => e.key), isActive: false })
  setLevel(queue[index]?.volume)
  await PlayerQueue.loadPlaylist(made, index)
  if (stale(mine, was)) return
  if (start > 0) await TrackPlayer.seek(start)
  if (stale(mine, was)) return
  if (!paused && quiet === pauses) await TrackPlayer.play()
  else setState('paused')
  await purgeOthers(made)
}

// An empty playlist is the only way to make the library drop its items and leave the lock screen. What is on disk goes
// either way.
const empty = () =>
  PlayerQueue.createPlaylist('Queue')
    .then((id) => PlayerQueue.loadPlaylist(id))
    .finally(() => purgeOthers(null))

const emptyQueue = async () => {
  const [mine, was] = [epoch, lost]
  await halt()
  if (was !== lost) return
  queue = []
  leaving.clear()
  current = failed = playlist = null
  later.clear()
  over = between = false
  await empty()
  // A queue loaded meanwhile is not emptied by a clear that finished late.
  if (stale(mine, was)) return
  setState('idle')
  each((events) => events.onTrack?.(null))
}

// New addresses for the song playing wait until it is over: the library keeps the address of the track it is on.
const later = new Map<string, string>()
const applyLater = serial(async (id: string) => {
  const e = queue.find((x) => x.id === id)
  const source = later.get(id)
  if (!e || source === undefined || id === current) return void later.delete(id)
  await TrackPlayer.updateTracks([item({ ...e, source })])
  e.source = source
  later.delete(id)
})

// The positions of the longest run of songs already in their new order; every other song moves once.
const settled = (ranks: number[]) => {
  const tails: number[] = []
  const back = ranks.map(() => -1)
  ranks.forEach((rank, i) => {
    let [low, high] = [0, tails.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (ranks[tails[middle]] < rank) low = middle + 1
      else high = middle
    }
    if (low > 0) back[i] = tails[low - 1]
    tails[low] = i
  })
  const keep = new Set<number>()
  for (let i = tails.at(-1) ?? -1; i !== -1; i = back[i]) keep.add(i)
  return keep
}

// Only the newest order matters: one submitted later stops this one between moves.
let orders = 0
// The library is short of an order it was given, part of the way there or because a newer one stopped it: a move refused then
// leaves an order nobody asked for, and the queue is lost, while one refused before that leaves the order as it was.
let between = false
const arrange = serial(async (ids: string[], mine: number) => {
  const [era, was] = [epoch, lost]
  const known = new Set(queue.map((e) => e.id))
  const target = [...ids.filter((id) => known.has(id)), ...queue.filter((e) => !ids.includes(e.id)).map((e) => e.id)]
  const rank = new Map(target.map((id, i) => [id, i]))
  const keep = settled(queue.map((e) => rank.get(e.id) ?? 0))
  const staying = new Set(queue.filter((_, i) => keep.has(i)).map((e) => e.id))
  for (const [at, id] of target.entries()) {
    if (staying.has(id)) continue
    // A newer order, load or clear goes first.
    if (stale(era, was)) return
    if (mine !== orders) return void (between = true)
    const before = [...queue]
    const [moved] = queue.splice(queue.findIndex((e) => e.id === id), 1)
    // Right after the song it now follows, which is already in place.
    const to = at === 0 ? 0 : queue.findIndex((e) => e.id === target[at - 1]) + 1
    queue.splice(to, 0, moved)
    await PlayerQueue.reorderTrackInPlaylist(live(), moved.key, to).catch((error: unknown) => {
      if (stale(era, was)) throw error
      if (between) return whole(() => Promise.reject(error))()
      queue = before
      throw error
    })
    if (stale(era, was)) return
    between = true
  }
  between = false
})

const loadQueue = serial(whole(startQueue), true)
const clearQueue = serial(whole(emptyQueue), true)
const playQueued = serial(async (quiet: number) => {
  live()
  if (quiet === pauses) await TrackPlayer.play()
})

export const musicEngine: MusicEngine = {
  load: (tracks, options) => loadQueue(tracks, options, pauses),
  // Silence comes at once; emptying waits its turn.
  clear: () => {
    pauses++
    void halt().catch(() => undefined)
    return clearQueue()
  },
  // A refused insert or remove changed nothing, so the queue goes back to what it was.
  insert: serial(async (tracks, index) => {
    const [into, before, was] = [live(), queue, lost]
    const added = tracks.map((track) => ({ ...track, key: track.id }))
    queue = [...queue.slice(0, index), ...added, ...queue.slice(index)]
    await PlayerQueue.addTracksToPlaylist(into, added.map(item), index).catch((error: unknown) => {
      if (was === lost) queue = before
      throw error
    })
  }),
  remove: serial(async (ids) => {
    const [from, before, was] = [live(), queue, lost]
    const gone = queue.filter((e) => ids.includes(e.id))
    if (gone.length === queue.length) return whole(emptyQueue)()
    queue = queue.filter((e) => !gone.includes(e))
    gone.forEach((e) => leaving.set(e.key, e))
    await PlayerQueue.removeTracksFromPlaylist(from, gone.map((e) => e.key))
      .catch((error: unknown) => {
        if (was === lost) queue = before
        throw error
      })
      .finally(() => gone.forEach((e) => leaving.delete(e.key)))
  }),
  arrange: (ids) => arrange(ids, ++orders),
  setVolumes: serial(async (volumes) => {
    queue.forEach((e) => (e.volume = volumes[e.id] ?? e.volume))
    const playing = queue.find((e) => e.id === current)
    if (playing && volumes[playing.id] !== undefined) setLevel(playing.volume, fadeTime)
  }),
  setFavourites: serial(async (favourites) => {
    for (const e of queue.filter((e) => favourites[e.id] !== undefined)) {
      e.favourite = favourites[e.id]
      showFavourite(e)
    }
  }),
  replaceSources: serial(async (sources) => {
    const changed = queue.filter((e) => sources[e.id] !== undefined && sources[e.id] !== e.source)
    changed.forEach((e) => reported.delete(e.id))
    const playing = changed.find((e) => e.id === current && e.id !== failed)
    if (playing) later.set(playing.id, sources[playing.id])
    const stuck = changed.find((e) => e !== playing && e.id === failed)
    // Each address is recorded once the library has it.
    const now = changed.filter((e) => e !== playing && e !== stuck)
    await TrackPlayer.updateTracks(now.map((e) => item({ ...e, source: sources[e.id] })))
    now.forEach((e) => (e.source = sources[e.id]))
    if (stuck === undefined || !queue.includes(stuck)) return
    // The library keeps the address of the track it is on, so the failed one comes back under a fresh id right after itself and takes its place.
    const [old, fresh] = [stuck.key, { ...stuck, key: `${stuck.id}~${++generation}`, source: sources[stuck.id] }]
    await PlayerQueue.addTracksToPlaylist(live(), [item(fresh)], queue.indexOf(stuck) + 1)
    Object.assign(stuck, { key: fresh.key, source: fresh.source })
    failed = null
    showFavourite(stuck)
    await whole(() => PlayerQueue.removeTracksFromPlaylist(live(), [old]))()
  }),
  play: () => playQueued(pauses),
  pause: () => {
    pauses++
    return halt().catch(redacted)
  },
  // Moving in an empty engine is refused as lost, like every other call made for a queue it does not hold.
  seek: serial(async (seconds) => (live(), TrackPlayer.seek(Math.max(0, seconds)))),
  next: serial(async () => (live(), TrackPlayer.skipToNext())),
  previous: serial(async () => (live(), TrackPlayer.skipToPrevious())),
  skipTo: serial(async (id) => {
    live()
    const index = queue.findIndex((e) => e.id === id)
    if (index === -1) return
    // Asked for again, a song that failed may fail again and say so.
    reported.delete(id)
    await TrackPlayer.skipToIndex(index)
  }),
  setRepeat: serial((mode) => TrackPlayer.setRepeatMode(repeats[mode])),
  subscribe: (events) => {
    listeners.add(events)
    return () => void listeners.delete(events)
  },
}
