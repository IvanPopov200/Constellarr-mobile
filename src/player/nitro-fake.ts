import { PlayerQueue, TrackPlayer, type Reason, type TrackItem, type TrackPlayerState } from 'react-native-nitro-player'

type Options = {
  // Where the libraries differ: iOS holds no item after the end and reports a failure as a track change; Android stays on the
  // last item, and reports a failure through the state and stops after three in a row.
  platform?: 'ios' | 'android'
  // Whether a call refuses, before it changes anything.
  refuse?: (call: string) => boolean
  // The adapter's listeners, read by the test before it cleared the mocks, for what the library does by itself.
  changeTrack?: (track: TrackItem, reason?: Reason) => void
  changeState?: (state: TrackPlayerState, reason?: Reason) => void
}

// For tests that mock react-native-nitro-player with its own mock: keeps what the native side would hold, the playlists
// in their order, the one loaded, the place in it, and whether it plays, so a test compares outcomes instead of calls.
// It behaves like the patched libraries where that matters to the adapter.
export function fakeNitro({ platform = 'ios', refuse = () => false, changeTrack = () => {}, changeState = () => {} }: Options = {}) {
  const queue = jest.mocked(PlayerQueue)
  const player = jest.mocked(TrackPlayer)
  const native = { playlists: new Map<string, TrackItem[]>(), loaded: null as string | null, index: -1, playing: false, ended: false, failures: 0 }
  const list = (id: string) => {
    const tracks = native.playlists.get(id)
    if (!tracks) throw new Error(`Playlist not found: ${id}`)
    return tracks
  }
  // The ids of the loaded playlist, in order, the track playback is at, and the one it is on, which iOS lacks after the end.
  const order = () => native.playlists.get(native.loaded ?? '')?.map((t) => t.id) ?? []
  const track = () => native.playlists.get(native.loaded ?? '')?.[native.index]
  const on = () => (native.ended && platform === 'ios' ? null : (order()[native.index] ?? null))
  const fresh = () => {
    native.ended = false
    native.failures = 0
  }
  const refusing =
    <A extends unknown[], R>(name: string, work: (...args: A) => R) =>
    async (...args: A) => {
      if (refuse(name)) throw new Error(`${name} refused`)
      return work(...args)
    }

  let made = 0
  queue.createPlaylist.mockImplementation(
    refusing('createPlaylist', () => {
      const id = `list${++made}`
      native.playlists.set(id, [])
      return id
    }),
  )
  queue.deletePlaylist.mockImplementation(refusing('deletePlaylist', (id: string) => void (list(id), native.playlists.delete(id))))
  queue.getAllPlaylists.mockImplementation(() => [...native.playlists].map(([id, tracks]) => ({ id, name: 'Queue', tracks })))
  // Playback stays on its track when the loaded playlist changes around it, and goes on to the next one when that track is
  // removed.
  const following =
    <A extends [string, ...unknown[]]>(name: string, change: (...args: A) => void) =>
    refusing(name, (...args: A) => {
      const loaded = args[0] === native.loaded
      const [was, at] = [loaded ? list(args[0])[native.index]?.id : undefined, native.index]
      change(...args)
      if (was === undefined) return
      const now = list(args[0]).findIndex((t) => t.id === was)
      native.index = now !== -1 ? now : Math.min(at, list(args[0]).length - 1)
    })
  queue.addTracksToPlaylist.mockImplementation(
    following('addTracksToPlaylist', (id: string, tracks: TrackItem[], index?: number) => void list(id).splice(index ?? list(id).length, 0, ...tracks)),
  )
  queue.removeTracksFromPlaylist.mockImplementation(
    following('removeTracksFromPlaylist', (id: string, ids: string[]) => void native.playlists.set(id, list(id).filter((t) => !ids.includes(t.id)))),
  )
  queue.reorderTrackInPlaylist.mockImplementation(
    following('reorderTrackInPlaylist', (id: string, trackId: string, to: number) => {
      const tracks = list(id)
      const [moved] = tracks.splice(tracks.findIndex((t) => t.id === trackId), 1)
      tracks.splice(to, 0, moved)
    }),
  )
  queue.loadPlaylist.mockImplementation(
    refusing('loadPlaylist', (id: string, index?: number) => {
      // An empty playlist leaves nothing to play, also when the pause before it was refused.
      if (list(id).length === 0) native.playing = false
      native.loaded = id
      native.index = index ?? 0
      fresh()
    }),
  )
  player.skipToIndex.mockImplementation(
    refusing('skipToIndex', (index: number) => {
      native.index = index
      fresh()
      return true
    }),
  )
  const move = (by: number) => () => {
    const next = native.index + by
    if (next < 0 || next >= order().length) return
    native.index = next
    fresh()
  }
  player.skipToNext.mockImplementation(refusing('skipToNext', move(1)))
  player.skipToPrevious.mockImplementation(refusing('skipToPrevious', move(-1)))
  player.seek.mockImplementation(refusing('seek', () => undefined))
  // Playing again after the end starts the track it ended on from the beginning, as the patch makes both libraries do.
  player.play.mockImplementation(refusing('play', () => void ((native.playing = true), (native.ended = false))))
  player.pause.mockImplementation(refusing('pause', () => void (native.playing = false)))
  // Neither library changes the address of the track it is on.
  player.updateTracks.mockImplementation(
    refusing('updateTracks', (updates: TrackItem[]) => {
      for (const [id, tracks] of native.playlists)
        tracks.forEach((t, i) => {
          const update = updates.find((u) => u.id === t.id)
          if (update) tracks[i] = id === native.loaded && i === native.index ? { ...update, url: t.url } : update
        })
    }),
  )

  // The track playing reaches its end: the next one plays, or the queue ends.
  const end = () => {
    if (!native.playing || !track()) return
    native.failures = 0
    if (native.index < order().length - 1) {
      native.index++
      return changeTrack(track()!)
    }
    native.playing = false
    native.ended = true
    changeState(platform === 'ios' ? 'paused' : 'stopped', 'end')
  }
  // The track playback is on fails: the library moves on to the next one by itself. Android's player stops at the error and
  // plays again only once it moves on, which it does not after three in a row; on iOS the queue ends when the last one fails.
  const fail = () => {
    const failed = track()
    if (!failed) return
    const wanted = native.playing
    const last = native.index >= order().length - 1
    if (platform === 'ios') changeTrack(failed, 'error')
    else {
      native.playing = false
      changeState('stopped', 'error')
      if (++native.failures >= 3) return
    }
    if (last && platform === 'ios') {
      native.playing = false
      native.ended = true
      // The patch pauses the player itself, which is nobody's wish.
      if (wanted) changeState('paused')
      return changeState('paused', 'end')
    }
    if (last) return
    native.index++
    changeTrack(track()!)
    if (platform === 'android' && wanted) {
      native.playing = true
      changeState('playing')
    }
  }
  return { native, order, on, track, end, fail }
}
