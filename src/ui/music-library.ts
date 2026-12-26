import { useQuery } from '@tanstack/react-query'

import { artists, musicPlayback, type Album, type Artist, type HeldAlbum } from '@/api/music'
import { useRecentlyPlayed } from '@/player'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { usePlaybackSupported } from '@/ui/playback-support'

// Every artist with their albums, which Home, Music and its lists all read.
export function useArtists() {
  const client = useApi()
  const enabled = useSession().can('library.read')
  return useQuery({ queryKey: ['music', 'artists'], queryFn: ({ signal }) => artists(client, signal), enabled, refetchInterval: usePollInterval(30_000) })
}

// When the album last gained a file, or joined the library before files said so.
const arrived = (album: Album) => Math.max(Date.parse(album.addedAt) || 0, ...(album.files ?? []).map((file) => Date.parse(file.importedAt) || 0))

// The albums there is something to play from, newest in the library first.
export const newAlbums = (library: Artist[] = []) =>
  library
    .flatMap((artist) => artist.albums ?? [])
    .filter((album) => album.size > 0)
    .map((album) => ({ album, at: arrived(album) }))
    .sort((a, b) => b.at - a.at || a.album.title.localeCompare(b.album.title))

export type PlayedAlbum = { album: Album; playedAt: string }

// The played Jellyfin albums that Constellarr holds, in the order they were played.
export function playedAlbums(played: { itemId: string; playedAt: string }[], held: HeldAlbum[], library: Artist[]): PlayedAlbum[] {
  const albums = new Map(library.flatMap((artist) => artist.albums ?? []).map((album) => [album.id, album]))
  const holding = new Map(held.map(({ itemId, albumId }) => [itemId, albums.get(albumId)]))
  return played.flatMap(({ itemId, playedAt }) => {
    const album = holding.get(itemId)
    return album ? [{ album, playedAt }] : []
  })
}

// Empty until known, and wherever Jellyfin cannot be asked without asking the person first.
export function usePlayedAlbums(library: Artist[] | undefined) {
  const client = useApi()
  const supported = usePlaybackSupported('music') === 'supported'
  const { data: played } = useRecentlyPlayed(supported)
  const { data: held } = useQuery({ queryKey: ['music', 'playback'], queryFn: ({ signal }) => musicPlayback(client, signal), enabled: supported && !!played?.length })
  return played && held && library ? playedAlbums(played, held, library) : []
}
