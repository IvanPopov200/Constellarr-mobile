import { useMutation, useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams } from 'expo-router'
import { Alert, StyleSheet, View, useWindowDimensions } from 'react-native'

import { artist as loadArtist, monitorArtist, refreshArtist, type Artist, type MonitorOption } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { albumCount, albumGroups, artistStatus, monitorOption, monitorOptions, monitorWarning, monitoringSentence, plural, refreshWarning } from '@/features/library/music'
import { useMusicWrite } from '@/features/library/music-write'
import { libraryPoll } from '@/features/library/queries'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

function Monitoring({ artist }: { artist: Artist }) {
  const client = useApi()
  const { settle, fail } = useMusicWrite()
  // The server saves the mode before refreshing from MusicBrainz, so a failed refresh can still leave the new mode in place.
  const monitor = useMutation({
    mutationFn: async (option: MonitorOption) => {
      try {
        await monitorArtist(client, artist.id, option)
      } catch (error) {
        const saved = await loadArtist(client, artist.id).then((fresh) => monitorOption(fresh) === option, () => false)
        if (!saved) throw error
        Alert.alert('The discography was not refreshed', `Monitoring changed, but refreshing ${artist.name} from MusicBrainz failed. ${describeError(error).note}`)
      }
    },
    onSettled: settle,
  })
  const refresh = useMutation({ mutationFn: async () => (await refreshArtist(client, artist.id), await settle()), onError: fail })
  const current = monitorOption(artist)
  const ownMonitored = (artist.albums ?? []).filter((album) => album.monitored).length

  const change = (option: MonitorOption) => {
    if (option === current || monitor.isPending) return
    const warning = monitorWarning(option, artist.name)
    if (!warning) return monitor.mutate(option, { onError: fail })
    confirm({ title: `Monitor ${artist.name}?`, message: warning, confirmLabel: 'Monitor', destructive: false, action: () => monitor.mutateAsync(option) })
  }

  const refreshMetadata = () => {
    const warning = refreshWarning(artist)
    if (!warning) return refresh.mutate()
    confirm({ title: `Refresh ${artist.name}?`, message: warning, confirmLabel: 'Refresh', destructive: false, action: async () => refresh.mutate() })
  }

  return (
    <View style={styles.block}>
      <SectionHeader title="Monitor" />
      <Segmented value={monitor.isPending ? monitor.variables : current} onChange={change} options={monitorOptions} />
      {current === 'none' && ownMonitored > 0 && (
        <Text variant="label" tone="mutedForeground">
          New releases aren’t added. {plural(ownMonitored, 'album')} {ownMonitored === 1 ? 'is' : 'are'} still monitored on {ownMonitored === 1 ? 'its' : 'their'} own.
        </Text>
      )}
      {artist.musicBrainzId !== '' && <Button label="Refresh metadata" variant="outline" busy={refresh.isPending} onPress={refreshMetadata} />}
    </View>
  )
}

function ArtistView({ artist }: { artist: Artist }) {
  const { can } = useSession()
  const { width, gap } = posterGrid(useWindowDimensions().width)
  const albums = artist.albums ?? []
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
      {can('library.write') ? (
        <Monitoring artist={artist} />
      ) : (
        <Text variant="label" tone="mutedForeground">
          {monitoringSentence(artist)}
        </Text>
      )}
      {albums.length === 0 ? (
        <EmptyState title="No albums yet" note={artist.musicBrainzId ? 'Refresh metadata to load the discography from MusicBrainz.' : 'Add albums for this artist from the web app.'} />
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
