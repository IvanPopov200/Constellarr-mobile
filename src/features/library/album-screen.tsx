import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'

import { ApiError } from '@/api/client'
import { album as loadAlbum, albumPlayback, coverPath, type Album } from '@/api/music'
import { RequestAlbum } from '@/features/library/album-request'
import { albumSongs, albumStatus, plural, trackRows, typeLabel } from '@/features/library/music'
import { PlayControls, SongMenu, stillAdding, useMusicActions, type MusicActions } from '@/features/library/music-play'
import { libraryPoll } from '@/features/library/queries'
import { FailedDownload, ManageAction, ManageRow } from '@/features/library/title-parts'
import { useFavouriteMarks, useMusic, type Song } from '@/player'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Ambient } from '@/ui/ambient'
import { Button } from '@/ui/button'
import { EmptyState } from '@/ui/empty-state'
import { FavouriteButton, FavouriteMark } from '@/ui/favourite-button'
import { formatBytes, formatClock } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { usePageSize } from '@/ui/page'
import { usePlaybackSupported } from '@/ui/playback-support'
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
      {discs.length > 1 && <SectionHeader title={`Disc ${disc}`} />}
      <List plain>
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
                        {formatClock(row.duration)}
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

function AlbumView({ album }: { album: Album }) {
  const { can } = useSession()
  const router = useRouter()
  const client = useApi()
  const queries = useQueryClient()
  const { width, height } = usePageSize()
  const actions = useMusicActions()
  const write = can('library.write')
  const rows = trackRows(album)
  const onDisk = rows.some((row) => row.hasFile)
  // Never fresh: right after an import Jellyfin is still adding the album, so each press asks again.
  const playbackQuery = { queryKey: ['music', 'album', album.id, 'playback'] as const, queryFn: ({ signal }: { signal?: AbortSignal }) => albumPlayback(client, album.id, signal), staleTime: 0 }
  const playback = useQuery({ ...playbackQuery, enabled: usePlaybackSupported('music') === 'supported' && onDisk })
  const { songs, missing } = playback.data ? albumSongs(album, playback.data) : { songs: [], missing: 0 }
  useFavouriteMarks(playback.data ? [playback.data.itemId, ...songs.map((song) => song.itemId)] : [])
  const playNote = playback.error
    ? playback.error instanceof ApiError
      ? playback.error.message
      : undefined
    : playback.data && songs.length === 0
      ? stillAdding
      : missing > 0
        ? `Jellyfin is still adding ${missing === 1 ? 'one of these songs, so Play leaves it' : `${missing} of these songs, so Play leaves them`} out for now.`
        : undefined
  // A fresh answer on press, so a song Jellyfin added since the page opened plays too, kept for the page only while the press lasts.
  const load = async (signal: AbortSignal) => {
    const answer = await albumPlayback(client, album.id, signal)
    if (!signal.aborted) queries.setQueryData(playbackQuery.queryKey, answer)
    const { songs: latest } = albumSongs(album, answer)
    if (latest.length === 0) throw new ApiError('notFound', stillAdding)
    return latest
  }
  const seconds = rows.reduce((total, row) => total + row.duration, 0)
  const status = albumStatus(album)
  const absent = !onDisk && (status === statuses.missing || status === statuses.unmonitored)
  const target = { kind: 'album', id: album.id } as const
  const facts = [album.type.toLowerCase() !== 'album' && album.type && typeLabel(album.type), album.year || '', rows.length > 0 && plural(rows.length, 'song'), seconds > 0 && `${Math.round(seconds / 60)} min`].filter(Boolean).join(' · ')
  return (
    <>
      <Ambient cover={coverPath(album)} height={520} />
      <View style={styles.hero}>
        <Poster src={coverPath(album)} title={album.title} kind="music" width={Math.round(Math.min(300, height * 0.5, width * 0.6))} elevated rounded={radius.xl + 2} />
        <View style={styles.heading}>
          <Text variant="mediaTitle" accessibilityRole="header" style={styles.title}>
            {album.title}
          </Text>
          <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push(routes.artist(album.artistId))}>
            <Text style={styles.artist}>{album.artistName}</Text>
          </Pressable>
          {facts !== '' && (
            <Text variant="label" tone="mutedForeground" style={styles.facts}>
              {facts}
            </Text>
          )}
          {album.status !== 'failed' && status !== statuses.downloaded && <StatusLabel status={status} wrap />}
        </View>
      </View>
      {onDisk && (
        <PlayControls
          title={album.title}
          actions={actions}
          songs={load}
          note={playNote}
          accessory={
            playback.data?.itemId ? (
              <View style={styles.heart}>
                <FavouriteButton itemId={playback.data.itemId} title={album.title} size={20} />
              </View>
            ) : undefined
          }
        />
      )}
      {absent && (write ? <Button label="Choose a release" onPress={() => router.push(routes.manage(target, { releases: true }))} /> : <RequestAlbum album={album} size="md" />)}
      {album.status === 'failed' && <FailedDownload reason={failureText(album.error)} target={target} write={write} />}
      <Tracks album={album} songs={songs} actions={actions} />
      <ManageRow target={target} write={write} title={onDisk ? 'In your library' : 'Not in your library yet'} note={onDisk ? [album.format.toUpperCase(), album.size > 0 && formatBytes(album.size)].filter(Boolean).join(' · ') : status.label} />
    </>
  )
}

export function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const client = useApi()
  const query = useQuery({ queryKey: ['music', 'album', id], queryFn: ({ signal }) => loadAlbum(client, id, signal), refetchInterval: usePollInterval(libraryPoll) })
  const title = query.data?.title ?? ''
  return (
    <Screen onRefresh={query.refetch} top="floating">
      <Stack.Screen options={{ title, headerRight: query.data && (() => <ManageAction target={{ kind: 'album', id }} title={title} />) }} />
      <QueryView query={query}>{(album) => <AlbumView album={album} />}</QueryView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.lg + 2 },
  heading: { alignItems: 'center', gap: 3 },
  title: { fontSize: 22, lineHeight: 28, textAlign: 'center' },
  artist: { fontWeight: '600', color: 'rgba(245,245,247,0.84)' },
  facts: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'], textAlign: 'center' },
  heart: { width: 48, height: 48, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(28,28,30,0.78)' },
  block: { gap: space.sm },
  number: { width: 22, alignItems: 'center' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  figures: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
})
