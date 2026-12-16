import type { UseQueryResult } from '@tanstack/react-query'
import { Stack, useRouter } from 'expo-router'
import { useRef, useState, type ReactElement } from 'react'
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native'
import type { SearchBarCommands } from 'react-native-screens'

import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { ChipRow, PosterTile } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SearchInput } from '@/ui/search-input'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'
import { statuses } from '@/ui/status'
import { Text } from '@/ui/text'

import { arrange, filters, movieCard, seriesCard, sorts, type Card, type Filter, type Sort } from './library-model'
import { MusicLibrary } from './music-library'
import { useLiveProgress, useMovies, useSeriesList } from './queries'

type Kind = 'movies' | 'tv' | 'music'

const kinds: { value: Kind; label: string }[] = [
  { value: 'movies', label: 'Movies' },
  { value: 'tv', label: 'TV' },
  { value: 'music', label: 'Music' },
]

export function LibraryScreen() {
  const [kind, setKind] = useState<Kind>('movies')
  const [query, setQuery] = useState('')
  const search = useRef<SearchBarCommands>(null)
  // Each segment starts unfiltered, with its native search field empty.
  const choose = (next: Kind) => {
    search.current?.clearText()
    setKind(next)
    setQuery('')
  }
  const segments = <Segmented options={kinds} value={kind} onChange={choose} />
  return (
    <>
      {kind !== 'music' && (
        <Stack.SearchBar
          ref={search}
          placeholder={kind === 'movies' ? 'Search movies' : 'Search TV'}
          hideWhenScrolling={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery('')}
        />
      )}
      {kind === 'movies' && <MovieGrid header={segments} query={query} onQuery={setQuery} />}
      {kind === 'tv' && <SeriesGrid header={segments} query={query} onQuery={setQuery} />}
      {kind === 'music' && <MusicLibrary header={segments} />}
    </>
  )
}

function MovieGrid({ header, query, onQuery }: { header: ReactElement; query: string; onQuery: (text: string) => void }) {
  const movies = useMovies()
  const percents = useLiveProgress(movies.data, movies.dataUpdatedAt)
  return <Grid kind="movie" header={header} query={query} onQuery={onQuery} source={movies} cards={movies.data?.map(movieCard)} percents={percents} />
}

function SeriesGrid({ header, query, onQuery }: { header: ReactElement; query: string; onQuery: (text: string) => void }) {
  const series = useSeriesList()
  return <Grid kind="tv" header={header} query={query} onQuery={onQuery} source={series} cards={series.data?.map(seriesCard)} />
}

type GridProps = {
  kind: 'movie' | 'tv'
  header: ReactElement
  query: string
  onQuery: (text: string) => void
  source: UseQueryResult<unknown[]>
  cards: Card[] | undefined
  // Live transfer percentages by job, applied as each poster renders so a moving download never re-sorts the grid.
  percents?: Record<string, number>
}

// One poster grid for movies or series: quick filter chips and a compact sort toggle sit under the segments.
function Grid({ kind, header, query, onQuery, source, cards, percents }: GridProps) {
  const [sort, setSort] = useState<Sort>('added')
  const [filter, setFilter] = useState<Filter>('all')
  const [showSort, setShowSort] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { columns, width, gap } = posterGrid(useWindowDimensions().width)
  const noun = kind === 'movie' ? 'movies' : 'series'
  const visible = cards ? arrange(cards, { query, filter, sort }) : []
  const sortOptions = kind === 'movie' ? sorts : sorts.filter((option) => option.value !== 'size')
  const activeSort = sortOptions.find((option) => option.value === sort)?.label ?? 'Sort'

  const refresh = async () => {
    setRefreshing(true)
    await source.refetch()
    setRefreshing(false)
  }

  const toolbar = cards && cards.length > 0 && (
    <View style={styles.toolbar}>
      <ChipRow options={filters} value={filter} onChange={setFilter} />
      <View style={styles.summary}>
        <Text variant="label" tone="mutedForeground" style={styles.count}>
          {visible.length === cards.length ? `${cards.length} ${noun}` : `${visible.length} of ${cards.length} ${noun}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showSort }}
          hitSlop={8}
          onPress={() => setShowSort(!showSort)}
          style={({ pressed }) => [styles.sortButton, pressed && styles.pressed]}>
          <Icon ios="arrow.up.arrow.down" android="swap_vert" size={12} tone="mutedForeground" />
          <Text variant="label" tone="foreground" style={styles.sortLabel}>
            {activeSort}
          </Text>
          <Icon ios={showSort ? 'chevron.up' : 'chevron.down'} android={showSort ? 'expand_less' : 'expand_more'} size={12} tone="mutedForeground" />
        </Pressable>
      </View>
      {showSort && (
        <List>
          {sortOptions.map((option) => (
            <ListRow
              key={option.value}
              title={option.label}
              onPress={() => {
                setSort(option.value)
                setShowSort(false)
              }}
              trailing={option.value === sort ? <Icon ios="checkmark" android="check" /> : undefined}
            />
          ))}
        </List>
      )}
    </View>
  )

  return (
    <FlatList
      key={columns}
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      data={visible}
      numColumns={columns}
      columnWrapperStyle={{ gap }}
      ItemSeparatorComponent={RowGap}
      keyExtractor={(card) => card.id}
      extraData={percents}
      renderItem={({ item }) => <PosterCard card={item} kind={kind} width={width} percent={item.job ? percents?.[item.job] : undefined} />}
      ListHeaderComponent={
        <View style={styles.header}>
          {header}
          {Platform.OS === 'web' && <SearchInput value={query} onChangeText={onQuery} placeholder={kind === 'movie' ? 'Search movies' : 'Search TV'} />}
          {visible.length > 0 && source.isError && (
            <Callout tone="warning" title={describeError(source.error).title}>
              Showing what was loaded before.
            </Callout>
          )}
          {toolbar}
        </View>
      }
      ListEmptyComponent={
        <QueryView
          query={source}
          loading={<SkeletonPosters label={`Loading ${noun}`} />}
          empty={{
            when: (data) => data.length === 0,
            title: kind === 'movie' ? 'No movies yet' : 'No series yet',
            note: 'Request titles from Explore or add them in the web app.',
          }}>
          {() => (
            <EmptyState
              title={`No ${noun} match`}
              note="Try a different search or show everything."
              action={filter !== 'all' ? <Button label="Show everything" variant="outline" onPress={() => setFilter('all')} /> : undefined}
            />
          )}
        </QueryView>
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} />}
    />
  )
}

const RowGap = () => <View style={styles.rowGap} />

// Downloaded titles show their year cleanly; everything else surfaces its state right on the poster.
function PosterCard({ card, kind, width, percent }: { card: Card; kind: 'movie' | 'tv'; width: number; percent?: number }) {
  const router = useRouter()
  const status = percent === undefined ? card.status : statuses.downloading(percent)
  return (
    <PosterTile
      title={card.title}
      subtitle={card.year > 0 ? String(card.year) : undefined}
      poster={card.poster}
      kind={kind}
      width={width}
      status={card.state === 'downloaded' ? null : status}
      progress={percent}
      accessibilityLabel={`${card.title}, ${status.label}`}
      onPress={() => router.push(kind === 'movie' ? routes.movie(card.id) : routes.series(card.id))}
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  header: { gap: space.md, marginBottom: space.lg },
  rowGap: { height: space.lg },
  toolbar: { gap: space.md },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  count: { fontVariant: ['tabular-nums'] },
  sortButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: space.sm + 2,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  sortLabel: { fontWeight: '600' },
  pressed: { opacity: 0.7 },
})
