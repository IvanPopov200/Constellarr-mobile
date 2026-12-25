import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { ActivityIndicator, StyleSheet, View, useWindowDimensions } from 'react-native'

import { ApiError } from '@/api/client'
import { needs } from '@/api/jellyfin'
import { musicPlayback, type Artist } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { favouriteMusic, plural } from '@/features/library/music'
import { PlayControls, SongMenu, useMusicActions } from '@/features/library/music-play'
import { playbackNote, usePlaybackSupported } from '@/features/library/queries'
import { useFavouriteItems, useMusic } from '@/player'
import { useApi } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { EmptyState } from '@/ui/empty-state'
import { formatDuration } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster, posterGrid } from '@/ui/poster'
import { ErrorState } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

// The person's favourite songs and albums from their Jellyfin account, limited to music Constellarr manages; artists is the
// Music segment's query, whose albums carry the titles and covers.
export function MusicFavourites({ artists }: { artists: UseQueryResult<Artist[]> }) {
  const client = useApi()
  const router = useRouter()
  const music = useMusic()
  const actions = useMusicActions()
  const supported = usePlaybackSupported('music')
  const { width, gap } = posterGrid(useWindowDimensions().width)
  const { query, show } = useFavouriteItems(supported === 'supported')
  const held = useQuery({ queryKey: ['music', 'playback'], queryFn: ({ signal }) => musicPlayback(client, signal), enabled: supported === 'supported' })

  if (supported && supported !== 'supported') return <EmptyState title="Favourites" note={playbackNote(supported, 'music')} />
  // Reading them would ask about an unencrypted address or for the Jellyfin password, which only a press may do.
  const ask = query.data === null || needs(query.error, 'passwordRequired')
  if (ask) {
    return (
      <View style={styles.block}>
        <EmptyState
          title="Your favourites are on Jellyfin"
          note="Showing them needs your Jellyfin sign-in."
          action={<Button label="Show favourites" variant="outline" busy={actions.pending === 'show'} onPress={() => void actions.run('show', show)} />}
        />
        {actions.problem}
      </View>
    )
  }
  const error = query.error ?? held.error ?? artists.error
  if (error && !(query.data && held.data && artists.data)) {
    // Constellarr answers 409 when Jellyfin is not connected or the account is not linked to a Jellyfin user.
    if (error instanceof ApiError && error.status === 409) return <EmptyState title="Jellyfin is not connected" note={error.message} />
    return <ErrorState error={error} onRetry={() => void Promise.all([query.refetch(), held.refetch(), artists.refetch()])} retrying={query.isFetching || held.isFetching || artists.isFetching} />
  }
  if (!query.data || !held.data || !artists.data) return <SkeletonRows label="Loading favourites" />

  const { songs, albums, outside } = favouriteMusic(query.data, held.data, artists.data)
  const elsewhere = outside > 0 && (
    <Text variant="label" tone="faintForeground">
      {`${plural(outside, 'favourite')} from outside your Constellarr library ${outside === 1 ? 'is' : 'are'} not shown.`}
    </Text>
  )
  if (songs.length === 0 && albums.length === 0) {
    return (
      <View style={styles.block}>
        <EmptyState title="No favourites yet" note="Tap the heart on a song or album to keep it here." />
        {elsewhere}
      </View>
    )
  }
  return (
    <>
      {songs.length > 0 && (
        <View style={styles.block}>
          <SectionHeader title="Songs" />
          <PlayControls title="favourite songs" actions={actions} songs={async () => songs} />
          <List>
            {songs.map((song, index) => (
              <ListRow
                key={song.key}
                title={song.title}
                subtitle={`${song.artist} · ${song.album}`}
                onPress={() => void actions.run(song.key, () => music.play(songs, { index }))}
                leading={
                  <View>
                    <Poster src={song.cover} title={song.album} kind="music" width={40} />
                    {actions.pending === song.key && <ActivityIndicator style={StyleSheet.absoluteFill} color={colors.foreground} />}
                  </View>
                }
                trailing={
                  <View style={styles.trailing}>
                    {song.duration > 0 && (
                      <Text variant="label" tone="mutedForeground" style={styles.figures}>
                        {formatDuration(song.duration)}
                      </Text>
                    )}
                    <SongMenu song={song} actions={actions} more={[{ label: 'Go to album', onPress: () => router.push(routes.album(song.albumId)) }]} />
                  </View>
                }
              />
            ))}
          </List>
        </View>
      )}
      {albums.length > 0 && (
        <View style={styles.block}>
          <SectionHeader title="Albums" />
          <View style={[styles.grid, { gap }]}>
            {albums.map((album) => (
              <AlbumTile key={album.id} album={album} subtitle={album.artistName} width={width} />
            ))}
          </View>
        </View>
      )}
      {elsewhere}
    </>
  )
}

const styles = StyleSheet.create({
  block: { gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  figures: { fontVariant: ['tabular-nums'] },
})
