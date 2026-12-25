import { Platform } from 'react-native'
import { PlayerQueue, TrackPlayer, type RepeatMode as NitroRepeat, type TrackItem } from 'react-native-nitro-player'

import type { MusicEngine, MusicEvents, MusicState, MusicTrack, RepeatMode } from '@/player/music-engine'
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
let state: MusicState = 'idle'
let over = false
let generation = 0
// The player's volume, 0 to 1, and the one it is set or fading to.
let level = 1
let aim = 1
let fading: ReturnType<typeof setInterval> | undefined
const fadeTime = 1500

const item = ({ key, title, artist, album, duration, source, artworkURL }: Entry): TrackItem => ({
  id: key,
  title,
  artist,
  album,
  duration,
  url: source,
  artwork: artworkURL ?? null,
})

const entry = (key: string) => queue.find((e) => e.key === key)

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

const setState = (next: MusicState) => {
  if (next === state) return
  state = next
  watch()
  each((events) => events.onState?.(next))
}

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
  void (queue.at(-1)?.id === id ? TrackPlayer.pause() : TrackPlayer.skipToNext()).catch(() => undefined)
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
  current = id
  setLevel(entry(track.id)?.volume)
  failed = null
  clock = -1
  watch()
  each((events) => events.onTrack?.(id))
})

TrackPlayer.onPlaybackStateChange((next, reason) => {
  // Android reports a failure as a state while still on the track that failed, then moves on by itself. On iOS the
  // library's error states can arrive after the patch has moved on, so they are left out.
  if (reason === 'error') {
    if (Platform.OS !== 'android' || current === null) return
    setState('paused')
    return fail(current)
  }
  // The library reports the end of the queue as paused on iOS and stopped on Android, both with reason end; iOS then reports paused and buffering without one.
  if (reason === 'end') over = true
  else if (over && next !== 'playing') return
  else if (next === 'playing') over = false
  setState(next === 'playing' || next === 'buffering' ? next : over ? 'ended' : queue.length ? 'paused' : 'idle')
})

TrackPlayer.onPlaybackProgressChange((seconds, duration, sought) => {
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
    if (++failures === 3) void TrackPlayer.pause().catch(() => undefined)
  }
  if (reported.has(id)) return
  reported.add(id)
  each((events) => events.onError?.(id, 'This song could not be played.'))
}

const guarded =
  <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
  (...args: A) =>
    run(...args).catch((error: unknown) => {
      throw new Error(redact(error instanceof Error ? error.message : String(error)))
    })

const live = () => {
  if (playlist === null) throw new Error('Nothing is queued.')
  return playlist
}

const load: MusicEngine['load'] = guarded(async (tracks, { index = 0, position: start = 0, paused = false } = {}) => {
  if (tracks.length === 0) return clear()
  await ready
  // Paused first, so neither the old queue nor the new one's first second plays during the switch.
  await TrackPlayer.pause()
  const old = playlist
  playlist = await PlayerQueue.createPlaylist('Queue')
  queue = tracks.map((track) => ({ ...track, key: track.id }))
  current = failed = null
  failures = 0
  reported = new Set()
  over = false
  await PlayerQueue.addTracksToPlaylist(playlist, queue.map(item))
  setLevel(queue[index]?.volume)
  await PlayerQueue.loadPlaylist(playlist, index)
  if (start > 0) await TrackPlayer.seek(start)
  if (!paused) await TrackPlayer.play()
  if (old !== null) await PlayerQueue.deletePlaylist(old)
})

const clear: MusicEngine['clear'] = guarded(async () => {
  await TrackPlayer.pause()
  queue = []
  current = failed = playlist = null
  over = false
  // An empty playlist is the only way to make the library drop its items and leave the lock screen.
  await PlayerQueue.loadPlaylist(await PlayerQueue.createPlaylist('Queue'))
  await purge()
  setState('idle')
  each((events) => events.onTrack?.(null))
})

export const musicEngine: MusicEngine = {
  load,
  clear,
  insert: guarded(async (tracks, index) => {
    if (playlist === null) return load(tracks, { paused: true })
    const added = tracks.map((track) => ({ ...track, key: track.id }))
    queue.splice(index, 0, ...added)
    await PlayerQueue.addTracksToPlaylist(playlist, added.map(item), index)
  }),
  remove: guarded(async (ids) => {
    const gone = queue.filter((e) => ids.includes(e.id))
    queue = queue.filter((e) => !ids.includes(e.id))
    if (queue.length === 0) return clear()
    await PlayerQueue.removeTracksFromPlaylist(live(), gone.map((e) => e.key))
  }),
  arrange: guarded(async (ids) => {
    for (const [index, id] of ids.entries()) {
      const from = queue.findIndex((e) => e.id === id)
      if (from === -1 || from === index) continue
      const [moved] = queue.splice(from, 1)
      queue.splice(index, 0, moved)
      await PlayerQueue.reorderTrackInPlaylist(live(), moved.key, index)
    }
  }),
  setVolumes: guarded(async (volumes) => {
    queue.forEach((e) => (e.volume = volumes[e.id] ?? e.volume))
    const playing = queue.find((e) => e.id === current)
    if (playing && volumes[playing.id] !== undefined) setLevel(playing.volume, fadeTime)
  }),
  setFavourites: guarded(async (favourites) => {
    for (const e of queue.filter((e) => favourites[e.id] !== undefined)) {
      e.favourite = favourites[e.id]
      showFavourite(e)
    }
  }),
  replaceSources: guarded(async (sources) => {
    const changed = queue.filter((e) => sources[e.id] !== undefined && sources[e.id] !== e.source)
    changed.forEach((e) => {
      e.source = sources[e.id]
      reported.delete(e.id)
    })
    const stuck = changed.find((e) => e.id === failed)
    await TrackPlayer.updateTracks(changed.filter((e) => e !== stuck).map(item))
    if (stuck === undefined) return
    // The library keeps the address of the track it is on, so the failed one comes back under a fresh id right after itself and takes its place.
    const old = stuck.key
    stuck.key = `${stuck.id}~${++generation}`
    failed = null
    await PlayerQueue.addTracksToPlaylist(live(), [item(stuck)], queue.indexOf(stuck) + 1)
    showFavourite(stuck)
    await PlayerQueue.removeTracksFromPlaylist(live(), [old])
  }),
  play: guarded(() => TrackPlayer.play()),
  pause: guarded(() => TrackPlayer.pause()),
  seek: guarded((seconds) => TrackPlayer.seek(Math.max(0, seconds))),
  next: guarded(() => TrackPlayer.skipToNext()),
  previous: guarded(() => TrackPlayer.skipToPrevious()),
  skipTo: guarded(async (id) => {
    const index = queue.findIndex((e) => e.id === id)
    if (index === -1) return
    // Asked for again, a song that failed may fail again and say so.
    reported.delete(id)
    await TrackPlayer.skipToIndex(index)
  }),
  setRepeat: guarded((mode) => TrackPlayer.setRepeatMode(repeats[mode])),
  subscribe: (events) => {
    listeners.add(events)
    return () => void listeners.delete(events)
  },
}
