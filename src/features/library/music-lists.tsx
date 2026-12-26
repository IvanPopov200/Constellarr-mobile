import type { UseQueryResult } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native'

import type { Album, Artist } from '@/api/music'
import { AlbumTile } from '@/features/library/album-tile'
import { albumCount, artistStatus, musicCount, musicItems } from '@/features/library/music'
import { colors, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { ListItem, ListRow } from '@/ui/list'
import { useArtists } from '@/ui/music-library'
import { usePageSize } from '@/ui/page'
import { posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SearchInput } from '@/ui/search-input'
import { SkeletonPosters, SkeletonRows } from '@/ui/skeleton'
import { StatusLabel, statuses } from '@/ui/status'

type Show = 'albums' | 'wanted'

function useRefresh(query: UseQueryResult<unknown>) {
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    await query.refetch()
    setRefreshing(false)
  }
  return <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} />
}

// The states a list has instead of its rows.
function Nothing({ query, search, onClear, loading, title, note }: { query: UseQueryResult<Artist[]>; search: string; onClear: () => void; loading: ReactNode; title: string; note?: string }) {
  return (
    <QueryView query={query} loading={loading} empty={{ when: (data) => data.length === 0, title: 'No music yet', note: 'Add artists and albums from the web app.' }}>
      {() => (search.trim() ? <EmptyState title={`Nothing matches “${search.trim()}”`} action={<Button label="Clear search" variant="outline" onPress={onClear} />} /> : <EmptyState title={title} note={note} />)}
    </QueryView>
  )
}

const Stale = ({ query }: { query: UseQueryResult<unknown> }) =>
  query.isError && query.data !== undefined ? (
    <Callout tone="warning" title={describeError(query.error).title}>
      Showing what was loaded before.
    </Callout>
  ) : null

// Every album by artist, or only those the server still looks for.
export function AlbumsScreen() {
  const query = useArtists()
  const [show, setShow] = useState<Show>('albums')
  const [search, setSearch] = useState('')
  const refreshControl = useRefresh(query)
  const { columns, width, gap } = posterGrid(usePageSize().width)
  const library = query.data ?? []
  return (
    <>
      <Stack.Screen options={{ title: 'Albums' }} />
      <FlatList
        key={columns}
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={refreshControl}
        data={musicItems(library, show, search) as Album[]}
        keyExtractor={(album) => album.id}
        numColumns={columns}
        columnWrapperStyle={{ gap }}
        ItemSeparatorComponent={RowGap}
        renderItem={({ item }) => <AlbumTile album={item} subtitle={item.artistName} width={width} />}
        ListHeaderComponent={
          library.length > 0 ? (
            <View style={styles.header}>
              <SearchInput value={search} onChangeText={setSearch} placeholder="Search albums and artists" />
              <ChipRow
                options={[
                  { value: 'albums', label: 'All', count: musicCount(library, 'albums') },
                  { value: 'wanted', label: 'Wanted', count: musicCount(library, 'wanted') },
                ]}
                value={show}
                onChange={setShow}
              />
              <Stale query={query} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <Nothing
            query={query}
            search={search}
            onClear={() => setSearch('')}
            loading={<SkeletonPosters square count={12} label="Loading albums" />}
            title={show === 'wanted' ? 'Nothing wanted' : 'No albums yet'}
            note={show === 'wanted' ? 'Every monitored album has its files.' : undefined}
          />
        }
      />
    </>
  )
}

export function ArtistsScreen() {
  const query = useArtists()
  const [search, setSearch] = useState('')
  const refreshControl = useRefresh(query)
  const artists = musicItems(query.data ?? [], 'artists', search) as Artist[]
  return (
    <>
      <Stack.Screen options={{ title: 'Artists' }} />
      <FlatList
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={refreshControl}
        data={artists}
        keyExtractor={(artist) => artist.id}
        renderItem={({ item, index }) => {
          const status = artistStatus(item)
          return (
            <ListItem index={index} count={artists.length}>
              <ListRow
                title={item.name}
                subtitle={albumCount(item.albums ?? [])}
                leading={<Avatar name={item.name} size={40} />}
                trailing={status === statuses.downloaded || status === statuses.unmonitored ? undefined : <StatusLabel status={status} />}
                href={routes.artist(item.id)}
                chevron
              />
            </ListItem>
          )
        }}
        ListHeaderComponent={
          (query.data ?? []).length > 0 ? (
            <View style={styles.header}>
              <SearchInput value={search} onChangeText={setSearch} placeholder="Search artists" />
              <Stale query={query} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={<Nothing query={query} search={search} onClear={() => setSearch('')} loading={<SkeletonRows label="Loading artists" />} title="No artists yet" />}
      />
    </>
  )
}

const RowGap = () => <View style={styles.rowGap} />

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  header: { gap: space.md, marginBottom: space.lg },
  rowGap: { height: space.xl },
})
