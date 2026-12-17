import { useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'

import { album as loadAlbum, coverPath, grabRelease, searchAlbum, type Album } from '@/api/music'
import { albumStatus, plural, trackRows, typeLabel } from '@/features/library/music'
import { libraryPoll } from '@/features/library/queries'
import { ReleaseSearch } from '@/features/library/release-search'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { BackdropArtwork } from '@/ui/cinematic'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { formatBytes, formatDuration } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel, statuses } from '@/ui/status'
import { Text } from '@/ui/text'
import { failureText } from '@/ui/transfer-failure'

function Tracks({ album }: { album: Album }) {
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
          .map((row) => (
            <ListRow
              key={row.key}
              title={row.title}
              subtitle={row.artist && row.artist !== album.artistName ? row.artist : undefined}
              leading={
                <Text variant="label" tone="faintForeground" style={styles.number}>
                  {row.number || '–'}
                </Text>
              }
              trailing={
                <View style={styles.trailing}>
                  {partial && !row.hasFile && <StatusLabel status={statuses.missing} />}
                  {row.duration > 0 && (
                    <Text variant="label" tone="mutedForeground" style={styles.figures}>
                      {formatDuration(row.duration)}
                    </Text>
                  )}
                </View>
              }
            />
          ))}
      </List>
    </View>
  ))
}

function AlbumView({ album, openReleases }: { album: Album; openReleases: boolean }) {
  const { can } = useSession()
  const router = useRouter()
  const client = useApi()
  const { width } = useWindowDimensions()
  const rows = trackRows(album)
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
      <Tracks album={album} />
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
  number: { width: 22, textAlign: 'right', fontVariant: ['tabular-nums'] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  figures: { fontVariant: ['tabular-nums'] },
})
