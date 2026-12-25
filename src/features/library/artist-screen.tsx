import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams } from 'expo-router'
import { StyleSheet, View, useWindowDimensions } from 'react-native'

import { ApiError } from '@/api/client'
import { artistPlayback, album as loadAlbum, artist as loadArtist, type Album, type Artist } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { albumCount, albumGroups, albumSongs, artistStatus, monitoringSentence } from '@/features/library/music'
import { PlayControls, useMusicActions } from '@/features/library/music-play'
import { libraryPoll } from '@/features/library/queries'
import { usePollInterval } from '@/session/live'
import { useApi } from '@/session/session'
import { space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { EmptyState } from '@/ui/empty-state'
import { posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

function ArtistView({ artist }: { artist: Artist }) {
  const { width, gap } = posterGrid(useWindowDimensions().width)
  const client = useApi()
  const queries = useQueryClient()
  const actions = useMusicActions()
  const albums = artist.albums ?? []
  // Every album Jellyfin has, in the order the page shows them; the artist's list carries no tracks, so each album is read.
  // signal ends with the press, so a lookup that finishes after the page or the account has gone fills no cache.
  const load = async (signal: AbortSignal) => {
    const playable = await artistPlayback(client, artist.id, signal)
    const shown = albumGroups(albums).flatMap((group) => group.albums)
    const songs = (
      await Promise.all(
        shown.flatMap((album) => {
          const playback = playable.find((item) => item.albumId === album.id)
          if (!playback) return []
          const key = ['music', 'album', album.id] as const
          const read = async () => {
            const detail: Album = queries.getQueryData<Album>(key) ?? (await loadAlbum(client, album.id, signal))
            if (!signal.aborted) queries.setQueryData(key, detail)
            return albumSongs(detail, playback).songs
          }
          return [read()]
        }),
      )
    ).flat()
    if (songs.length === 0) throw new ApiError('notFound', 'Jellyfin is still adding this artist’s albums. Press Play again in a minute.')
    return songs
  }
  const meta = [artist.type && artist.type !== 'Person' ? artist.type : '', artist.disambiguation, albumCount(albums)].filter(Boolean).join(' · ')
  return (
    <>
      <View style={styles.hero}>
        <Avatar name={artist.name} size={96} />
        <View style={styles.heading}>
          <Text variant="mediaTitle" accessibilityRole="header">
            {artist.name}
          </Text>
          <Text variant="label" tone="mutedForeground">
            {meta}
          </Text>
          <StatusLabel status={artistStatus(artist)} />
        </View>
      </View>
      <Text variant="label" tone="mutedForeground">{monitoringSentence(artist)}</Text>
      {albums.some((album) => album.size > 0) && <PlayControls title={artist.name} actions={actions} songs={load} />}
      {albums.length === 0 ? (
        <EmptyState title="No albums yet" note="Albums will appear here when the server lists them." />
      ) : (
        albumGroups(albums).map((group) => (
          <View key={group.title} style={styles.block}>
            <SectionHeader title={group.title} />
            <View style={[styles.grid, { columnGap: gap }]}>
              {group.albums.map((album) => (
                <AlbumTile key={album.id} album={album} subtitle={album.year ? String(album.year) : 'Undated'} width={width} />
              ))}
            </View>
          </View>
        ))
      )}
    </>
  )
}

export function ArtistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const client = useApi()
  const query = useQuery({ queryKey: ['music', 'artist', id], queryFn: ({ signal }) => loadArtist(client, id, signal), refetchInterval: usePollInterval(libraryPoll) })
  return (
    <Screen onRefresh={query.refetch}>
      <Stack.Screen options={{ title: query.data?.name ?? '', headerLargeTitle: false }} />
      <QueryView query={query} loading={<SkeletonPosters square count={6} label="Loading artist" />}>
        {(artist) => <ArtistView artist={artist} />}
      </QueryView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  heading: { flex: 1, minWidth: 0, gap: space.xs },
  block: { gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.xl },
})
