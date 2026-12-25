import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState, type ReactElement } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'

import { artists, type Album, type Artist } from '@/api/music'
import { AlbumDiscover } from '@/features/library/album-discover'
import { AlbumTile } from '@/features/library/album-tile'
import { MusicFavourites } from '@/features/library/music-favourites'
import { albumCount, artistStatus, downloadedAlbumIds, musicCount, musicItems, unmonitoredAlbums, type MusicView } from '@/features/library/music'
import { libraryPoll } from '@/features/library/queries'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Recommendations } from '@/ui/recommendations'
import { routes } from '@/ui/routes'
import { SearchInput } from '@/ui/search-input'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel, statuses } from '@/ui/status'
import { Text } from '@/ui/text'

type MusicTab = MusicView | 'favourites' | 'discover'

const isArtist = (item: Album | Artist): item is Artist => !('artistId' in item)

function ArtistTile({ artist, width }: { artist: Artist; width: number }) {
  const status = artistStatus(artist)
  const router = useRouter()
  const count = albumCount(artist.albums ?? [])
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${artist.name}, ${count}, ${status.label}`}
      onPress={() => router.push(routes.artist(artist.id))}
      style={({ pressed }) => [styles.artist, { width }, pressed && styles.pressed]}>
      <Avatar name={artist.name} size={width} />
      <Text variant="label" numberOfLines={1} style={styles.name}>
        {artist.name}
      </Text>
      <Text variant="label" tone="mutedForeground" numberOfLines={1}>
        {count}
      </Text>
      {status !== statuses.downloaded && <StatusLabel status={status} />}
    </Pressable>
  )
}

const RowGap = () => <View style={styles.rowGap} />

// The Music segment of the Library tab. It is the screen's scrolling list, so the Library screen renders it in place
// of its own list and passes its segment control as header, which scrolls with the covers.
export function MusicLibrary({ header }: { header?: ReactElement }) {
  const client = useApi()
  const queries = useQueryClient()
  const { can } = useSession()
  // Change events keep it current; it polls only while the event stream is down.
  const query = useQuery({ queryKey: ['music', 'artists'], queryFn: ({ signal }) => artists(client, signal), refetchInterval: usePollInterval(libraryPoll) })
  const [view, setView] = useState<MusicTab>('albums')
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const { columns, width, gap } = posterGrid(useWindowDimensions().width)

  const library = query.data ?? []
  const count = (of: MusicView) => musicCount(library, of)
  const searching = search.trim() !== ''
  const tabs: { value: MusicTab; label: string; count?: number }[] = [
    { value: 'albums', label: 'Albums', count: library.length > 0 ? count('albums') : undefined },
    { value: 'artists', label: 'Artists', count: library.length > 0 ? count('artists') : undefined },
    { value: 'wanted', label: 'Wanted', count: library.length > 0 ? count('wanted') : undefined },
    { value: 'favourites', label: 'Favourites' },
    { value: 'discover', label: 'Discover' },
  ]

  const refresh = async () => {
    setRefreshing(true)
    await Promise.all([
      query.refetch(),
      queries.invalidateQueries({ queryKey: view === 'favourites' ? ['playback', 'favourites'] : ['recommendations', 'music'] }),
      view === 'favourites' && queries.invalidateQueries({ queryKey: ['music', 'playback'] }),
    ])
    setRefreshing(false)
  }

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} />

  if (view === 'favourites') {
    return (
      <MusicFavourites
        artists={query}
        refreshControl={refreshControl}
        header={
          <>
            {header}
            <ChipRow options={tabs} value={view} onChange={setView} />
          </>
        }
      />
    )
  }

  if (view === 'discover') {
    const missingFromArtists = unmonitoredAlbums(library)
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.discoverContent}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={refreshControl}>
        {header}
        <ChipRow options={tabs} value={view} onChange={setView} />
        <Recommendations
          scope="music"
          empty={
            !can('requests.write') && missingFromArtists.length === 0 ? (
              <EmptyState title="Discover music" note="Personalized album picks appear here when enabled in the main app." />
            ) : undefined
          }
        />
        <AlbumDiscover downloaded={downloadedAlbumIds(library)} />
        {missingFromArtists.length > 0 ? (
          <View style={styles.section}>
            <SectionHeader title="From your artists" />
            <View style={[styles.grid, { gap }]}>
              {missingFromArtists.map((album) => (
                <AlbumTile key={album.id} album={album} subtitle={[album.artistName, album.year > 0 ? String(album.year) : ''].filter(Boolean).join(' · ')} width={width} />
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    )
  }

  const items = musicItems(library, view, search)

  return (
    <FlatList<Album | Artist>
      key={columns}
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} />}
      data={items}
      keyExtractor={(item) => item.id}
      numColumns={columns}
      columnWrapperStyle={columns > 1 ? { gap } : undefined}
      ItemSeparatorComponent={RowGap}
      renderItem={({ item }) => (isArtist(item) ? <ArtistTile artist={item} width={width} /> : <AlbumTile album={item} subtitle={item.artistName} width={width} />)}
      ListHeaderComponent={
        <View style={styles.header}>
          {header}
          <ChipRow options={tabs} value={view} onChange={setView} />
          {library.length > 0 && (
            <SearchInput value={search} onChangeText={setSearch} placeholder={view === 'artists' ? 'Search artists' : 'Search albums and artists'} />
          )}
          {query.isError && items.length > 0 && (
            <Callout tone="warning" title={describeError(query.error).title}>
              Showing what was loaded before.
            </Callout>
          )}
        </View>
      }
      ListEmptyComponent={
        <QueryView
          query={query}
          loading={<SkeletonPosters square count={12} label="Loading music" />}
          empty={{
            when: (data) => data.length === 0,
            title: 'No music yet',
            note: can('requests.write') ? 'Switch to Discover to request albums, or add artists in the web app.' : 'Add artists and albums from the web app.',
          }}>
          {() =>
            searching ? (
              <EmptyState title={`Nothing matches “${search.trim()}”`} action={<Button label="Clear search" variant="outline" onPress={() => setSearch('')} />} />
            ) : (
              <EmptyState title="Nothing wanted" note="Every monitored album has its files." />
            )
          }
        </QueryView>
      }
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg },
  discoverContent: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  header: { gap: space.md, marginBottom: space.lg },
  section: { gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  rowGap: { height: space.xl },
  artist: { gap: 2, alignItems: 'center' },
  pressed: { opacity: 0.7 },
  name: { marginTop: space.sm - 2, fontSize: 13, fontWeight: '500' },
})
