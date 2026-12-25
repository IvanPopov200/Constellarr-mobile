import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { ActivityIndicator, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'

import { ApiError } from '@/api/client'
import { albumPlayback, album as loadAlbum, coverPath, grabRelease, searchAlbum, type Album } from '@/api/music'
import { albumSongs, albumStatus, plural, trackRows, typeLabel } from '@/features/library/music'
import { PlayControls, SongMenu, useMusicActions, type MusicActions } from '@/features/library/music-play'
import { libraryPoll, usePlaybackSupported } from '@/features/library/queries'
import { useFavouriteMarks, useMusic, type Song } from '@/player'
import { ReleaseSearch } from '@/features/library/release-search'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { BackdropArtwork } from '@/ui/cinematic'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { FavouriteButton, FavouriteMark } from '@/ui/favourite-button'
import { formatBytes, formatDuration } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel, statuses } from '@/ui/status'
import { Text } from '@/ui/text'
import { failureText } from '@/ui/transfer-failure'

// songs are the ones Jellyfin can stream; only those can be tapped, which plays the album from there.
function Tracks({ album, songs, actions }: { album: Album; songs: Song[]; actions: MusicActions }) {
  const music = useMusic()
  const rows = trackRows(album)
  if (rows.length === 0) return <EmptyState title="No tracklist yet" note="The server has no track information for this album yet." />
  // Missing is worth marking only beside tracks that have files; a whole missing album says so in its status.
  const partial = rows.some((row) => row.hasFile) && rows.some((row) => !row.hasFile)
  const discs = [...new Set(rows.map((row) => row.disc))]
  return discs.map((disc) => (
    <View key={disc} style={styles.block}>
      <SectionHeader title={discs.length > 1 ? `Disc ${disc}` : 'Tracks'} />
      <List>
        {rows
          .filter((row) => row.disc === disc)
          .map((row) => {
            const index = songs.findIndex((song) => song.key === row.key)
            const song = songs[index]
            // By Jellyfin item, so a song started from Favourites or anywhere else is marked too.
            const playing = song !== undefined && music.current?.itemId === song.itemId
            return (
              <ListRow
                key={row.key}
                title={row.title}
                subtitle={row.artist && row.artist !== album.artistName ? row.artist : undefined}
                onPress={song && (() => void actions.run(row.key, (signal) => music.play(songs, { index, signal })))}
                status={actions.pending === row.key ? 'Loading' : playing ? 'Playing' : undefined}
                leading={
                  <View style={styles.number}>
                    {actions.pending === row.key ? (
                      <ActivityIndicator size="small" color={colors.foreground} />
                    ) : playing ? (
                      <Icon ios="speaker.wave.2.fill" android="volume_up" size={14} />
                    ) : (
                      <Text variant="label" tone="faintForeground" style={styles.figures}>
                        {row.number || '–'}
                      </Text>
                    )}
                  </View>
                }
                trailing={
                  <View style={styles.trailing}>
                    {partial && !row.hasFile && <StatusLabel status={statuses.missing} />}
                    {song && <FavouriteMark itemId={song.itemId} />}
                    {row.duration > 0 && (
                      <Text variant="label" tone="mutedForeground" style={styles.figures}>
                        {formatDuration(row.duration)}
                      </Text>
                    )}
                  </View>
                }
                menu={song && <SongMenu song={song} actions={actions} />}
              />
            )
          })}
      </List>
    </View>
  ))
}

function AlbumView({ album, openReleases }: { album: Album; openReleases: boolean }) {
  const { can } = useSession()
  const router = useRouter()
  const client = useApi()
  const queries = useQueryClient()
  const { width } = useWindowDimensions()
  const actions = useMusicActions()
  const rows = trackRows(album)
  const onDisk = rows.some((row) => row.hasFile)
  // Never fresh: right after an import Jellyfin is still adding the album, so each press asks again.
  const playbackQuery = { queryKey: ['music', 'album', album.id, 'playback'] as const, queryFn: ({ signal }: { signal?: AbortSignal }) => albumPlayback(client, album.id, signal), staleTime: 0 }
  const playback = useQuery({ ...playbackQuery, enabled: usePlaybackSupported('music') === 'supported' && onDisk })
  const { songs, missing } = playback.data ? albumSongs(album, playback.data) : { songs: [], missing: 0 }
  useFavouriteMarks(playback.data ? [playback.data.itemId, ...songs.map((song) => song.itemId)] : [])
  const none = 'Jellyfin is still adding this album. Press Play again in a minute.'
  const playNote = playback.error
    ? playback.error instanceof ApiError
      ? playback.error.message
      : undefined
    : playback.data && songs.length === 0
      ? none
      : missing > 0
        ? `Jellyfin is still adding ${missing === 1 ? 'one of these songs, so Play leaves it' : `${missing} of these songs, so Play leaves them`} out for now.`
        : undefined
  // A fresh answer on press, so a song Jellyfin added since the page opened plays too, kept for the page only while the press lasts.
  const load = async (signal: AbortSignal) => {
    const answer = await albumPlayback(client, album.id, signal)
    if (!signal.aborted) queries.setQueryData(playbackQuery.queryKey, answer)
    const { songs: latest } = albumSongs(album, answer)
    if (latest.length === 0) throw new ApiError('notFound', none)
    return latest
  }
  const seconds = rows.reduce((total, row) => total + row.duration, 0)
  const failed = album.status === 'failed'
  const reason = failureText(album.error)
  const facts = [
    rows.length > 0 ? `${plural(rows.length, 'song')}${seconds > 0 ? `, ${Math.round(seconds / 60)} min` : ''}` : '',
    album.format.toUpperCase(),
    album.size > 0 ? formatBytes(album.size) : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <View style={styles.hero}>
        <BackdropArtwork poster={coverPath(album)} width={width} />
        <View style={styles.heroInner}>
          <Poster src={coverPath(album)} title={album.title} kind="music" width={212} elevated rounded={radius.xl} />
          <View style={styles.heading}>
            <Text variant="label" tone="mutedForeground" style={styles.centered}>
              {[typeLabel(album.type), album.year || ''].filter(Boolean).join(' · ')}
            </Text>
            <Text variant="mediaTitle" accessibilityRole="header" style={styles.centered}>
              {album.title}
            </Text>
            <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push(routes.artist(album.artistId))} style={styles.artist}>
              <Text tone="mutedForeground" style={styles.artistName}>
                {album.artistName}
              </Text>
            </Pressable>
            {facts !== '' && (
              <Text variant="label" tone="faintForeground" style={styles.centered}>
                {facts}
              </Text>
            )}
            <StatusLabel status={failed && reason ? statuses.failed() : albumStatus(album)} wrap />
          </View>
        </View>
      </View>
      {failed && (
        <Callout tone="danger" title="Download failed">
          {reason || 'The download could not complete.'}
        </Callout>
      )}
      {onDisk && (
        <PlayControls
          title={album.title}
          actions={actions}
          songs={load}
          note={playNote}
          accessory={playback.data?.itemId ? <FavouriteButton itemId={playback.data.itemId} title={album.title} /> : undefined}
        />
      )}
      {can('library.write') && (
        <ReleaseSearch
          label={failed ? 'Choose another release' : 'Choose a release'}
          root="music"
          search={() => searchAlbum(client, album.id)}
          grab={(release) => grabRelease(client, album.id, release.id, !release.decision.allowed)}
          hasFiles={album.size > 0}
          variant={failed ? 'primary' : 'outline'}
          autoSearch={openReleases}
        />
      )}
      <Tracks album={album} songs={songs} actions={actions} />
    </>
  )
}

export function AlbumScreen() {
  const { id, releases } = useLocalSearchParams<{ id: string; releases?: string }>()
  const client = useApi()
  const query = useQuery({ queryKey: ['music', 'album', id], queryFn: ({ signal }) => loadAlbum(client, id, signal), refetchInterval: usePollInterval(libraryPoll) })
  return (
    <Screen onRefresh={query.refetch} bleedTop={Boolean(query.data)}>
      <Stack.Screen options={{ title: query.data?.title ?? '', headerLargeTitle: false }} />
      <QueryView query={query}>{(album) => <AlbumView album={album} openReleases={releases === '1'} />}</QueryView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  hero: {
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.lg,
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  heroInner: { alignItems: 'center', gap: space.lg, zIndex: 2 },
  heading: { alignItems: 'center', gap: space.xs },
  centered: { textAlign: 'center' },
  artist: { alignSelf: 'center' },
  artistName: { fontWeight: '600' },
  block: { gap: space.md },
  number: { width: 22, alignItems: 'flex-end' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  figures: { fontVariant: ['tabular-nums'] },
})
