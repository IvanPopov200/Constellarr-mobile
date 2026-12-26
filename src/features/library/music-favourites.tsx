import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native'

import { ApiError } from '@/api/client'
import { needs } from '@/api/jellyfin'
import { musicPlayback, type Album } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { favouriteMusic, plural } from '@/features/library/music'
import { PlayControls, SongMenu, useMusicActions } from '@/features/library/music-play'
import { playbackNote, usePlaybackSupported } from '@/ui/playback-support'
import { useFavouriteItems, useMusic, type Song } from '@/player'
import { useApi } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { formatClock } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { ListItem, ListRow } from '@/ui/list'
import { useArtists } from '@/ui/music-library'
import { usePageSize } from '@/ui/page'
import { Poster, posterGrid } from '@/ui/poster'
import { ErrorState } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

const none: Song[] = []

// The list's rows: each song, then the albums' heading and their covers a grid row at a time, so neither is mounted at once.
type Row = { kind: 'song'; song: Song; index: number } | { kind: 'albums heading' } | { kind: 'albums'; albums: Album[] }

// The person's favourite songs and albums from their Jellyfin account, limited to music Constellarr manages; the library's
// albums carry the titles and covers. Songs and albums are virtualized, so thousands of favourites scroll as smoothly as a few.
export function FavouritesScreen() {
  const queries = useQueryClient()
  const artists = useArtists()
  const [refreshing, setRefreshing] = useState(false)
  const client = useApi()
  const router = useRouter()
  const music = useMusic()
  const actions = useMusicActions()
  const supported = usePlaybackSupported('music')
  const { columns, width, gap } = posterGrid(usePageSize().width)
  const { query, show } = useFavouriteItems(supported === 'supported')
  const held = useQuery({ queryKey: ['music', 'playback'], queryFn: ({ signal }) => musicPlayback(client, signal), enabled: supported === 'supported' })
  const sources = [query, held, artists] as const
  const loaded = query.data && held.data && artists.data ? favouriteMusic(query.data, held.data, artists.data) : null
  const songs = loaded?.songs ?? none
  const albums = loaded?.albums ?? []
  const rows: Row[] = [
    ...songs.map((song, index): Row => ({ kind: 'song', song, index })),
    ...(albums.length > 0 ? [{ kind: 'albums heading' } as const] : []),
    ...Array.from({ length: Math.ceil(albums.length / columns) }, (_, i): Row => ({ kind: 'albums', albums: albums.slice(i * columns, (i + 1) * columns) })),
  ]

  const refresh = async () => {
    setRefreshing(true)
    await Promise.all([artists.refetch(), queries.invalidateQueries({ queryKey: ['playback', 'favourites'] }), queries.invalidateQueries({ queryKey: ['music', 'playback'] })])
    setRefreshing(false)
  }

  // Everything but the list itself: the states before there is one, or what heads it.
  const state = (): ReactNode => {
    if (supported && supported !== 'supported') return <EmptyState title="Favourites are not available" note={playbackNote(supported, 'music')} />
    // Reading them would ask about an unencrypted address or for the Jellyfin password, which only a press may do.
    if (query.data === null || needs(query.error, 'passwordRequired')) {
      return (
        <View style={styles.block}>
          <EmptyState title="Your favourites are on Jellyfin" note="Showing them needs your Jellyfin sign-in." action={<Button label="Show favourites" variant="outline" busy={actions.pending === 'show'} onPress={() => void actions.run('show', show)} />} />
          {actions.problem}
        </View>
      )
    }
    if (!loaded) {
      const error = sources.find((source) => source.isError && source.data === undefined)?.error
      // Constellarr answers 409 when Jellyfin is not connected or the account is not linked to a Jellyfin user.
      if (error instanceof ApiError && error.status === 409) return <EmptyState title="Jellyfin is not connected" note={error.message} />
      if (error) return <ErrorState error={error} onRetry={() => void Promise.all(sources.map((source) => source.refetch()))} retrying={sources.some((source) => source.isFetching)} />
      return <SkeletonRows label="Loading favourites" />
    }
    // A refresh that failed leaves what was loaded on screen, and says so.
    const stale = sources.find((source) => source.isError)
    return (
      <>
        {stale && (
          <Callout tone="warning" title={describeError(stale.error).title}>
            Showing what was loaded before.
          </Callout>
        )}
        {songs.length === 0 && loaded.albums.length === 0 ? (
          <EmptyState title="No favourites yet" note="Tap the heart on a song or album to keep it here." />
        ) : songs.length > 0 ? (
          <View style={styles.block}>
            <SectionHeader title="Songs" />
            <PlayControls title="favourite songs" actions={actions} songs={async () => songs} />
          </View>
        ) : null}
      </>
    )
  }

  const footer = loaded && loaded.outside > 0 && (
    <Text variant="label" tone="faintForeground">
      {`${plural(loaded.outside, 'favourite')} from outside your Constellarr library ${loaded.outside === 1 ? 'is' : 'are'} not shown.`}
    </Text>
  )

  return (
    <>
      <Stack.Screen options={{ title: 'Favourites' }} />
      <FlatList
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} />}
        data={rows}
        extraData={[actions.pending, music.current?.itemId]}
        keyExtractor={(row) => (row.kind === 'song' ? row.song.key : row.kind === 'albums' ? row.albums[0].id : row.kind)}
        ListHeaderComponent={<View style={styles.header}>{state()}</View>}
        renderItem={({ item: row }) => {
          if (row.kind === 'albums heading')
            return (
              <View style={styles.albumsHeading}>
                <SectionHeader title="Albums" />
              </View>
            )
          if (row.kind === 'albums')
            return (
              <View style={[styles.grid, { gap }]}>
                {row.albums.map((album) => (
                  <AlbumTile key={album.id} album={album} subtitle={album.artistName} width={width} />
                ))}
              </View>
            )
          const { song, index } = row
          return (
            <ListItem index={index} count={songs.length}>
              <ListRow
                title={song.title}
                subtitle={`${song.artist} · ${song.album}`}
                onPress={() => void actions.run(song.key, (signal) => music.play(songs, { index, signal }))}
                leading={
                  <View>
                    <Poster src={song.cover} title={song.album} kind="music" width={40} />
                    {actions.pending === song.key && <ActivityIndicator style={StyleSheet.absoluteFill} color={colors.foreground} />}
                  </View>
                }
                trailing={
                  <View style={styles.trailing}>
                    {music.current?.itemId === song.itemId && <Icon ios="speaker.wave.2.fill" android="volume_up" size={14} />}
                    {song.duration > 0 && (
                      <Text variant="label" tone="mutedForeground" style={styles.figures}>
                        {formatClock(song.duration)}
                      </Text>
                    )}
                  </View>
                }
                menu={<SongMenu song={song} actions={actions} more={[{ label: 'Go to album', onPress: () => router.push(routes.album(song.albumId)) }]} />}
              />
            </ListItem>
          )
        }}
        ListFooterComponent={footer ? <View style={styles.footer}>{footer}</View> : undefined}
      />
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  header: { gap: space.lg, marginBottom: space.md },
  footer: { gap: space.lg, marginTop: space.xl },
  block: { gap: space.md },
  grid: { flexDirection: 'row', marginBottom: space.xl },
  albumsHeading: { marginTop: space.xl, marginBottom: space.md },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  figures: { fontVariant: ['tabular-nums'] },
})
