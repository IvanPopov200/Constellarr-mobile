import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState, type ReactElement } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native'

import { artists, type Album, type Artist } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { albumCount, artistStatus, musicCount, musicItems, type MusicView } from '@/features/library/music'
import { libraryPoll } from '@/features/library/queries'
import { useApi } from '@/session/session'
import { usePollInterval } from '@/session/live'
import { colors, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SearchInput } from '@/ui/search-input'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel, statuses } from '@/ui/status'
import { Text } from '@/ui/text'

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
  // Change events keep it current; it polls only while the event stream is down.
  const query = useQuery({ queryKey: ['music', 'artists'], queryFn: ({ signal }) => artists(client, signal), refetchInterval: usePollInterval(libraryPoll) })
  const [view, setView] = useState<MusicView>('albums')
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const { columns, width, gap } = posterGrid(useWindowDimensions().width)

  const library = query.data ?? []
  const items = musicItems(library, view, search)
  const count = (of: MusicView) => musicCount(library, of)
  const searching = search.trim() !== ''

  const refresh = async () => {
    setRefreshing(true)
    await query.refetch()
    setRefreshing(false)
  }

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
          {library.length > 0 && (
            <>
              <SearchInput value={search} onChangeText={setSearch} placeholder={view === 'artists' ? 'Search artists' : 'Search albums and artists'} />
              <Segmented
                value={view}
                onChange={setView}
                options={[
                  { value: 'albums', label: 'Albums', count: count('albums') },
                  { value: 'artists', label: 'Artists', count: count('artists') },
                  { value: 'wanted', label: 'Wanted', count: count('wanted') },
                ]}
              />
            </>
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
          empty={{ when: (data) => data.length === 0, title: 'No music yet', note: 'Add artists and albums from the web app.' }}>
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
  header: { gap: space.md, marginBottom: space.lg },
  rowGap: { height: space.xl },
  artist: { gap: 2, alignItems: 'center' },
  pressed: { opacity: 0.7 },
  name: { marginTop: space.sm - 2, fontSize: 13, fontWeight: '500' },
})
