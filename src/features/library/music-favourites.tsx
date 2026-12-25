import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import type { ReactElement, ReactNode } from 'react'
import { ActivityIndicator, FlatList, StyleSheet, View, useWindowDimensions, type RefreshControlProps } from 'react-native'

import { ApiError } from '@/api/client'
import { needs } from '@/api/jellyfin'
import { musicPlayback, type Artist } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { favouriteMusic, plural } from '@/features/library/music'
import { PlayControls, SongMenu, useMusicActions } from '@/features/library/music-play'
import { playbackNote, usePlaybackSupported } from '@/features/library/queries'
import { useFavouriteItems, useMusic, type Song } from '@/player'
import { useApi } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { formatDuration } from '@/ui/format'
import { ListItem, ListRow } from '@/ui/list'
import { Poster, posterGrid } from '@/ui/poster'
import { ErrorState } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

const none: Song[] = []

// The person's favourite songs and albums from their Jellyfin account, limited to music Constellarr manages. It is the screen's
// scrolling list, with header (the Music segment's controls) on top; artists is the segment's query, whose albums carry the
// titles and covers. Songs are virtualized, so thousands of favourites scroll as smoothly as a few.
export function MusicFavourites({ artists, header, refreshControl }: { artists: UseQueryResult<Artist[]>; header: ReactNode; refreshControl: ReactElement<RefreshControlProps> }) {
  const client = useApi()
  const router = useRouter()
  const music = useMusic()
  const actions = useMusicActions()
  const supported = usePlaybackSupported('music')
  const { width, gap } = posterGrid(useWindowDimensions().width)
  const { query, show } = useFavouriteItems(supported === 'supported')
  const held = useQuery({ queryKey: ['music', 'playback'], queryFn: ({ signal }) => musicPlayback(client, signal), enabled: supported === 'supported' })
  const sources = [query, held, artists] as const
  const loaded = query.data && held.data && artists.data ? favouriteMusic(query.data, held.data, artists.data) : null
  const songs = loaded?.songs ?? none

  // Everything but the list itself: the states before there is one, or what heads it.
  const state = (): ReactNode => {
    if (supported && supported !== 'supported') return <EmptyState title="Favourites" note={playbackNote(supported, 'music')} />
    // Reading them would ask about an unencrypted address or for the Jellyfin password, which only a press may do.
    if (query.data === null || needs(query.error, 'passwordRequired')) {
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

  const footer = loaded && (
    <>
      {loaded.albums.length > 0 && (
        <View style={styles.block}>
          <SectionHeader title="Albums" />
          <View style={[styles.grid, { gap }]}>
            {loaded.albums.map((album) => (
              <AlbumTile key={album.id} album={album} subtitle={album.artistName} width={width} />
            ))}
          </View>
        </View>
      )}
      {loaded.outside > 0 && (
        <Text variant="label" tone="faintForeground">
          {`${plural(loaded.outside, 'favourite')} from outside your Constellarr library ${loaded.outside === 1 ? 'is' : 'are'} not shown.`}
        </Text>
      )}
    </>
  )

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={refreshControl}
      data={songs}
      extraData={actions.pending}
      keyExtractor={(song) => song.key}
      ListHeaderComponent={
        <View style={styles.header}>
          {header}
          {state()}
        </View>
      }
      renderItem={({ item: song, index }) => (
        <ListItem index={index} count={songs.length}>
          <ListRow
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
              song.duration > 0 ? (
                <Text variant="label" tone="mutedForeground" style={styles.figures}>
                  {formatDuration(song.duration)}
                </Text>
              ) : undefined
            }
            menu={<SongMenu song={song} actions={actions} more={[{ label: 'Go to album', onPress: () => router.push(routes.album(song.albumId)) }]} />}
          />
        </ListItem>
      )}
      ListFooterComponent={footer ? <View style={styles.footer}>{footer}</View> : undefined}
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  header: { gap: space.lg, marginBottom: space.md },
  footer: { gap: space.lg, marginTop: space.xl },
  block: { gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  figures: { fontVariant: ['tabular-nums'] },
})
