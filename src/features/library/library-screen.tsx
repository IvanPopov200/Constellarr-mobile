import type { UseQueryResult } from '@tanstack/react-query'
import { Stack, useRouter } from 'expo-router'
import { useState, type ReactElement } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native'

import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Poster, posterGrid } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

import { arrange, filters, movieCard, seriesCard, sorts, type Card, type Filter, type Sort } from './library-model'
import { MusicLibrary } from './music-library'
import { useMovieProgress, useMovies, useSeriesList } from './queries'

type Kind = 'movies' | 'tv' | 'music'

const kinds: { value: Kind; label: string }[] = [
  { value: 'movies', label: 'Movies' },
  { value: 'tv', label: 'TV' },
  { value: 'music', label: 'Music' },
]

export function LibraryScreen() {
  const [kind, setKind] = useState<Kind>('movies')
  const [query, setQuery] = useState('')
  // Each segment starts unfiltered, as its native search field does.
  const choose = (next: Kind) => {
    setKind(next)
    setQuery('')
  }
  const segments = <Segmented options={kinds} value={kind} onChange={choose} />
  return (
    <>
      {kind !== 'music' && (
        <Stack.SearchBar
          placeholder={kind === 'movies' ? 'Search movies' : 'Search TV'}
          hideWhenScrolling={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery('')}
        />
      )}
      {kind === 'movies' && <MovieGrid header={segments} query={query} />}
      {kind === 'tv' && <SeriesGrid header={segments} query={query} />}
      {kind === 'music' && <MusicLibrary header={segments} />}
    </>
  )
}

function MovieGrid({ header, query }: { header: ReactElement; query: string }) {
  useMovieProgress()
  const movies = useMovies()
  return <Grid kind="movie" header={header} query={query} source={movies} cards={movies.data?.map(movieCard)} />
}

function SeriesGrid({ header, query }: { header: ReactElement; query: string }) {
  const series = useSeriesList()
  return <Grid kind="tv" header={header} query={query} source={series} cards={series.data?.map(seriesCard)} />
}

type GridProps = {
  kind: 'movie' | 'tv'
  header: ReactElement
  query: string
  source: UseQueryResult<unknown[]>
  cards: Card[] | undefined
}

// One poster grid for movies or series: sort and filter sit under the segments and scroll with the posters.
function Grid({ kind, header, query, source, cards }: GridProps) {
  const [sort, setSort] = useState<Sort>('added')
  const [filter, setFilter] = useState<Filter>('all')
  const [options, setOptions] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { columns, width, gap } = posterGrid(useWindowDimensions().width)
  const noun = kind === 'movie' ? 'movies' : 'series'
  const visible = cards ? arrange(cards, { query, filter, sort }) : []
  const sortOptions = kind === 'movie' ? sorts : sorts.filter((option) => option.value !== 'size')

  const refresh = async () => {
    setRefreshing(true)
    await source.refetch()
    setRefreshing(false)
  }

  const toolbar = cards && cards.length > 0 && (
    <View style={styles.toolbar}>
      <View style={styles.summary}>
        <Text variant="label" tone="mutedForeground" style={styles.count}>
          {visible.length === cards.length ? `${cards.length} ${noun}` : `${visible.length} of ${cards.length} ${noun}`}
        </Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: options }} hitSlop={8} onPress={() => setOptions(!options)} style={styles.optionsButton}>
          <Text variant="label" tone={filter === 'all' ? 'foreground' : 'signal'}>
            {[sortOptions.find((option) => option.value === sort)?.label, filter !== 'all' && filters.find((option) => option.value === filter)?.label].filter(Boolean).join(' · ')}
          </Text>
          <Icon ios={options ? 'chevron.up' : 'chevron.down'} android={options ? 'expand_less' : 'expand_more'} size={12} tone="mutedForeground" />
        </Pressable>
      </View>
      {options && (
        <>
          <Text variant="label" tone="mutedForeground">
            Sort by
          </Text>
          <List>
            {sortOptions.map((option) => (
              <ListRow key={option.value} title={option.label} onPress={() => setSort(option.value)} trailing={option.value === sort ? <Icon ios="checkmark" android="check" /> : undefined} />
            ))}
          </List>
          <Text variant="label" tone="mutedForeground">
            Show
          </Text>
          <List>
            {filters.map((option) => (
              <ListRow key={option.value} title={option.label} onPress={() => setFilter(option.value)} trailing={option.value === filter ? <Icon ios="checkmark" android="check" /> : undefined} />
            ))}
          </List>
        </>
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
      renderItem={({ item }) => <PosterCard card={item} kind={kind} width={width} />}
      ListHeaderComponent={
        <View style={styles.header}>
          {header}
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
            note: 'Add titles from Explore or the web app.',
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

// Downloaded titles show their year; everything else shows its state, which is what a person scans the grid for.
function PosterCard({ card, kind, width }: { card: Card; kind: 'movie' | 'tv'; width: number }) {
  // Not Link asChild, which drops the Pressable's style function.
  const router = useRouter()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.title}, ${card.status.label}`}
      onPress={() => router.push(kind === 'movie' ? routes.movie(card.id) : routes.series(card.id))}
      style={({ pressed }) => [styles.card, { width }, pressed && styles.pressed]}>
      <Poster src={card.poster} title={card.title} kind={kind} width={width} />
      <Text numberOfLines={1} style={styles.title}>
        {card.title}
      </Text>
      {card.state === 'downloaded' ? (
        <Text variant="label" tone="mutedForeground">
          {card.year > 0 ? String(card.year) : ' '}
        </Text>
      ) : (
        <StatusLabel status={card.status} />
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg },
  header: { gap: space.md, marginBottom: space.lg },
  rowGap: { height: space.xl },
  toolbar: { gap: space.sm },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  count: { fontVariant: ['tabular-nums'] },
  optionsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 32,
  },
  card: { gap: space.xs },
  pressed: { opacity: 0.7 },
  title: { fontWeight: '500' },
})
