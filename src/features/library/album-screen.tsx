import { useMutation, useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { Pressable, StyleSheet, Switch, View, useWindowDimensions } from 'react-native'

import { errorIndexerFailures } from '@/api/movies'
import { album as loadAlbum, coverPath, grabRelease, monitorAlbum, refreshAlbum, searchAlbum, searchAlbumAutomatically, type Album, type MusicRelease } from '@/api/music'
import { indexerWarning, isConflict } from '@/features/library/library-model'
import { albumAutoSearchWarning, albumStatus, describeMusicAutoSearch, plural, releaseDetail, trackRows, typeLabel } from '@/features/library/music'
import { useMusicWrite } from '@/features/library/music-write'
import { libraryPoll } from '@/features/library/queries'
import { AutoSearchOutcome } from '@/features/library/release-search'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { BackdropArtwork } from '@/ui/cinematic'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { formatBytes, formatDuration } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { ErrorState, QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel, statuses } from '@/ui/status'
import { Text } from '@/ui/text'

function Tracks({ album }: { album: Album }) {
  const rows = trackRows(album)
  if (rows.length === 0) return <EmptyState title="No tracklist yet" note={album.musicBrainzId ? 'Refresh metadata to load it from MusicBrainz.' : undefined} />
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

function Actions({ album }: { album: Album }) {
  const client = useApi()
  const { settle, settleDownload, fail } = useMusicWrite()
  const monitor = useMutation({ mutationFn: async (monitored: boolean) => (await monitorAlbum(client, album.id, monitored), await settle()) })
  const refresh = useMutation({ mutationFn: async () => (await refreshAlbum(client, album.id), await settle()), onError: fail })
  const automatic = useMutation({
    mutationFn: () => searchAlbumAutomatically(client, album.id),
    onSuccess: (data) => {
      if (data.grabbed) void settleDownload()
    },
    onError: (error) => {
      if (isConflict(error)) void settleDownload()
    },
  })
  const choose = useMutation({ mutationFn: () => searchAlbum(client, album.id) })

  const download = (release: MusicRelease) => {
    const override = !release.decision.allowed
    const reasons = release.decision.reasons?.join('; ')
    return confirm({
      title: override ? 'Download anyway?' : `Download ${album.title}?`,
      message: `${release.title}\n${releaseDetail(release)}\n\n${override ? `The quality profile rejects it${reasons ? `: ${reasons}` : ''}.` : 'The download starts now and the album is imported when it finishes.'}`,
      confirmLabel: override ? 'Download anyway' : 'Download',
      destructive: false,
      action: async () => (await grabRelease(client, album.id, release.id, override), await settleDownload()),
    }).then((done) => done && choose.reset())
  }

  const searchAutomatically = () => {
    void confirm({
      title: `Search automatically for ${album.title}?`,
      message: albumAutoSearchWarning(album),
      confirmLabel: 'Search and download',
      destructive: false,
      action: async () => {
        choose.reset()
        automatic.mutate()
      },
    })
  }

  const chooseRelease = () => {
    automatic.reset()
    choose.mutate()
  }

  const setMonitored = (monitored: boolean) => {
    if (!monitored) return monitor.mutate(false, { onError: fail })
    confirm({
      title: `Monitor ${album.title}?`,
      message:
        album.size > 0
          ? 'Constellarr will look for better releases and download one when the quality profile wants an upgrade.'
          : 'Constellarr will search for a release and download it automatically.',
      confirmLabel: 'Monitor',
      destructive: false,
      action: () => monitor.mutateAsync(true),
    })
  }

  const releases = choose.data?.releases
  const warning = choose.data && indexerWarning(choose.data.failures)
  const feedback = automatic.data ? describeMusicAutoSearch(automatic.data) : undefined
  return (
    <>
      <View style={styles.block}>
        <List>
          <ListRow
            title="Monitor"
            trailing={<Switch value={monitor.isPending ? monitor.variables : album.monitored} disabled={monitor.isPending} onValueChange={setMonitored} trackColor={{ true: colors.success }} />}
          />
        </List>
        <Button label="Search automatically" busy={automatic.isPending} disabled={choose.isPending} onPress={searchAutomatically} />
        <Button label="Choose a release" variant="outline" busy={choose.isPending} disabled={automatic.isPending} onPress={chooseRelease} />
        {album.musicBrainzId !== '' && <Button label="Refresh metadata" variant="outline" busy={refresh.isPending} onPress={() => refresh.mutate()} />}
      </View>
      <AutoSearchOutcome feedback={feedback} error={automatic.error} onRetry={searchAutomatically} />
      {choose.isError && (
        <>
          <ErrorState error={choose.error} onRetry={chooseRelease} />
          {indexerWarning(errorIndexerFailures(choose.error)) && <Callout tone="warning">{indexerWarning(errorIndexerFailures(choose.error))}</Callout>}
        </>
      )}
      {releases && (
        <View style={styles.block}>
          <SectionHeader title="Releases" />
          {warning && <Callout tone="warning">{warning}</Callout>}
          {releases.length === 0 ? (
            <EmptyState title="No releases found" note="The indexers found nothing for this album." />
          ) : (
            <List>
              {releases.map((release) => {
                const reasons = release.decision.reasons?.join('; ')
                return (
                  <ListRow
                    key={release.id}
                    wrap
                    title={release.title}
                    disabled={!release.decision.allowed && !release.decision.overridable}
                    onPress={() => void download(release)}
                    subtitle={
                      <View>
                        <Text variant="label" tone="mutedForeground">
                          {releaseDetail(release)}
                        </Text>
                        {!release.decision.allowed && reasons ? (
                          <Text variant="label" tone="faintForeground">
                            {reasons}
                          </Text>
                        ) : null}
                      </View>
                    }
                  />
                )
              })}
            </List>
          )}
        </View>
      )}
    </>
  )
}

function AlbumView({ album }: { album: Album }) {
  const { can } = useSession()
  const router = useRouter()
  const { width } = useWindowDimensions()
  const rows = trackRows(album)
  const seconds = rows.reduce((total, row) => total + row.duration, 0)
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
            <StatusLabel status={albumStatus(album)} wrap />
            {!can('library.write') && (
              <Text variant="label" tone="mutedForeground">
                {album.monitored ? 'Monitored' : 'Not monitored'}
              </Text>
            )}
          </View>
        </View>
      </View>
      {can('library.write') && <Actions album={album} />}
      <Tracks album={album} />
    </>
  )
}

export function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const client = useApi()
  const query = useQuery({ queryKey: ['music', 'album', id], queryFn: ({ signal }) => loadAlbum(client, id, signal), refetchInterval: usePollInterval(libraryPoll) })
  return (
    <Screen onRefresh={query.refetch} bleedTop={Boolean(query.data)}>
      <Stack.Screen options={{ title: query.data?.title ?? '', headerLargeTitle: false }} />
      <QueryView query={query}>{(album) => <AlbumView album={album} />}</QueryView>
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
