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
  queue.addTracksToPlaylist.mockImplementation(async (id, tracks, index) => void list(id).splice(index ?? list(id).length, 0, ...tracks))
  queue.removeTracksFromPlaylist.mockImplementation(async (id, ids) => void native.playlists.set(id, list(id).filter((t) => !ids.includes(t.id))))
  queue.reorderTrackInPlaylist.mockImplementation(async (id, trackId, to) => {
    const tracks = list(id)
    const [moved] = tracks.splice(tracks.findIndex((t) => t.id === trackId), 1)
    tracks.splice(to, 0, moved)
  })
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
  const order = () => (native.loaded ? list(native.loaded).map((t) => t.id) : [])
  return { native, order, on: () => order()[native.index] ?? null }
}
