import { PlayerQueue, TrackPlayer, type TrackItem } from 'react-native-nitro-player'

// For tests that mock react-native-nitro-player with its own mock: keeps what the native side would hold, the playlists
// in their order, the one loaded, the place in it, and whether it plays, so a test compares outcomes instead of calls.
export function fakeNitro() {
  const queue = jest.mocked(PlayerQueue)
  const player = jest.mocked(TrackPlayer)
  const native = { playlists: new Map<string, TrackItem[]>(), loaded: null as string | null, index: -1, playing: false }
  const list = (id: string) => {
    const tracks = native.playlists.get(id)
    if (!tracks) throw new Error(`Playlist not found: ${id}`)
    return tracks
  }
  let made = 0
  queue.createPlaylist.mockImplementation(async () => {
    const id = `list${++made}`
    native.playlists.set(id, [])
    return id
  })
  queue.deletePlaylist.mockImplementation(async (id) => {
    list(id)
    native.playlists.delete(id)
  })
  queue.getAllPlaylists.mockImplementation(() => [...native.playlists].map(([id, tracks]) => ({ id, name: 'Queue', tracks })))
  // Like the library, playback stays on its track when the loaded playlist changes around it, and goes on to the next one when
  // that track is removed.
  const following =
    <A extends [string, ...unknown[]]>(change: (...args: A) => void) =>
    async (...args: A) => {
      const loaded = args[0] === native.loaded
      const [was, at] = [loaded ? list(args[0])[native.index]?.id : undefined, native.index]
      change(...args)
      if (was === undefined) return
      const now = list(args[0]).findIndex((t) => t.id === was)
      native.index = now !== -1 ? now : Math.min(at, list(args[0]).length - 1)
    }
  queue.addTracksToPlaylist.mockImplementation(following((id, tracks, index) => void list(id).splice(index ?? list(id).length, 0, ...tracks)))
  queue.removeTracksFromPlaylist.mockImplementation(following((id, ids) => void native.playlists.set(id, list(id).filter((t) => !ids.includes(t.id)))))
  queue.reorderTrackInPlaylist.mockImplementation(
    following((id, trackId, to) => {
      const tracks = list(id)
      const [moved] = tracks.splice(tracks.findIndex((t) => t.id === trackId), 1)
      tracks.splice(to, 0, moved)
    }),
  )
  queue.loadPlaylist.mockImplementation(async (id, index) => {
    list(id)
    native.loaded = id
    native.index = index ?? 0
  })
  player.skipToIndex.mockImplementation(async (index) => {
    native.index = index
    return true
  })
  player.play.mockImplementation(async () => void (native.playing = true))
  player.pause.mockImplementation(async () => void (native.playing = false))
  player.updateTracks.mockImplementation(async (updates) => {
    for (const tracks of native.playlists.values()) tracks.forEach((t, i) => (tracks[i] = updates.find((u) => u.id === t.id) ?? t))
  })
  // The ids of the loaded playlist, in order, and the one playback is on.
  const order = () => native.playlists.get(native.loaded ?? '')?.map((t) => t.id) ?? []
  return { native, order, on: () => order()[native.index] ?? null }
}
