import type { UseQueryResult } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native'

import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { NoAccess } from '@/ui/access'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { usePageSize } from '@/ui/page'
import { Poster, posterGrid } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { QueryView } from '@/ui/query-view'
import { RoundButton } from '@/ui/round-button'
import { routes } from '@/ui/routes'
import { TopFade, useTopInset } from '@/ui/screen'
import { SearchInput } from '@/ui/search-input'
import { SkeletonPosters } from '@/ui/skeleton'
import { statuses, toneColor } from '@/ui/status'
import { TabHeader, TitleSwitch } from '@/ui/tab-header'
import { Text } from '@/ui/text'

import { arrange, filters, movieCard, seriesCard, sorts, type Card, type Filter, type Sort } from './library-model'
import { useLiveProgress, useMovies, useSeriesList } from './queries'

type Kind = 'movie' | 'tv'

const kinds: { value: Kind; label: string }[] = [
  { value: 'movie', label: 'Movies' },
  { value: 'tv', label: 'TV' },
]
const gap = 10

export function LibraryScreen() {
  const { can } = useSession()
  const [kind, setKind] = useState<Kind>('movie')
  if (!can('library.read')) return <NoAccess tab="Library" title="No films or series here" note="Your role doesn’t include the library. Ask an administrator to add it." />
  return kind === 'movie' ? <Movies onKind={setKind} /> : <Shows onKind={setKind} />
}

function Movies({ onKind }: { onKind: (kind: Kind) => void }) {
  const movies = useMovies()
  const percents = useLiveProgress(movies.data, movies.dataUpdatedAt)
  return <Grid kind="movie" onKind={onKind} source={movies} cards={movies.data?.map(movieCard)} percents={percents} />
}

function Shows({ onKind }: { onKind: (kind: Kind) => void }) {
  const series = useSeriesList()
  return <Grid kind="tv" onKind={onKind} source={series} cards={series.data?.map(seriesCard)} />
}

type GridProps = {
  kind: Kind
  onKind: (kind: Kind) => void
  source: UseQueryResult<unknown[]>
  cards: Card[] | undefined
  // Live transfer percentages by job, applied as each poster renders so a moving download never re-sorts the grid.
  percents?: Record<string, number>
}

// A wall of posters. Search, filters and the order stay behind two buttons until they are asked for.
function Grid({ kind, onKind, source, cards, percents }: GridProps) {
  const [sort, setSort] = useState<Sort>('title')
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState<string>()
  const [arranging, setArranging] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const inset = useTopInset('none')
  const { columns, width } = posterGrid(usePageSize().width, gap)
  const noun = kind === 'movie' ? 'movies' : 'series'
  const searchLabel = kind === 'movie' ? 'Search movies' : 'Search TV'
  const visible = cards ? arrange(cards, { query: query ?? '', filter, sort }) : []
  const order = sorts.find((option) => option.value === sort)?.order

  const refresh = async () => {
    setRefreshing(true)
    await source.refetch()
    setRefreshing(false)
  }

  return (
    <View style={styles.screen}>
      <FlatList
        key={columns}
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingTop: inset + space.lg }]}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        data={visible}
        numColumns={columns}
        columnWrapperStyle={styles.row}
        ItemSeparatorComponent={RowGap}
        keyExtractor={(card) => card.id}
        extraData={percents}
        renderItem={({ item }) => <GridPoster card={item} kind={kind} width={width} percent={item.job ? percents?.[item.job] : undefined} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <View>
              <TabHeader title={<TitleSwitch options={kinds} value={kind} onChange={onKind} />}>
                {cards && cards.length > 0 && (
                  <>
                    <RoundButton
                      label={query === undefined ? searchLabel : 'Close search'}
                      ios={query === undefined ? 'magnifyingglass' : 'xmark'}
                      android={query === undefined ? 'search' : 'close'}
                      onPress={() => setQuery(query === undefined ? '' : undefined)}
                    />
                    <RoundButton label="Filter and sort" ios="slider.horizontal.3" android="tune" on={arranging || filter !== 'all'} onPress={() => setArranging(!arranging)} />
                  </>
                )}
              </TabHeader>
              {cards && cards.length > 0 && (
                <Text tone="mutedForeground" style={styles.count}>
                  {`${visible.length === cards.length ? cards.length : `${visible.length} of ${cards.length}`} ${noun}, ${order}`}
                </Text>
              )}
            </View>
            {query !== undefined && <SearchInput value={query} onChangeText={setQuery} placeholder={searchLabel} autoFocus />}
            {arranging && (
              <View style={styles.arrange}>
                <ChipRow options={filters} value={filter} onChange={setFilter} />
                <ChipRow options={kind === 'movie' ? sorts : sorts.filter((option) => option.value !== 'size')} value={sort} onChange={setSort} />
              </View>
            )}
            {visible.length > 0 && source.isError && (
              <Callout tone="warning" title={describeError(source.error).title}>
                Showing what was loaded before.
              </Callout>
            )}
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
            {() => <EmptyState title={`No ${noun} match`} note="Try a different search or show everything." action={filter !== 'all' ? <Button label="Show everything" variant="outline" onPress={() => setFilter('all')} /> : undefined} />}
          </QueryView>
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} progressViewOffset={inset} />}
      />
      <TopFade />
    </View>
  )
}

const RowGap = () => <View style={styles.rowGap} />

// The poster names the title; only one that cannot be played yet is dimmed and says why.
function GridPoster({ card, kind, width, percent }: { card: Card; kind: Kind; width: number; percent?: number }) {
  const router = useRouter()
  const progress = percent ?? card.progress
  const status = progress === undefined ? card.status : statuses.downloading(progress)
  // The reason of a failure is on the title's own page.
  const label = progress !== undefined ? `${Math.floor(progress)}%` : card.state === 'failed' ? statuses.failed().label : status.label
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[card.title, card.year > 0 && String(card.year), !card.playable && status.label].filter(Boolean).join(', ')}
      onPress={() => router.push(kind === 'movie' ? routes.movie(card.id) : routes.series(card.id))}
      style={({ pressed }) => pressed && styles.pressed}>
      <Poster src={card.poster} title={card.title} kind={kind} width={width} rounded={radius.lg} />
      {!card.playable && (
        <View style={styles.waiting}>
          <Text variant="label" numberOfLines={2} style={[styles.status, { color: colors[toneColor[status.tone]] }]}>
            {label}
          </Text>
          {progress !== undefined && <ProgressBar percent={progress} label={`${card.title} download`} />}
        </View>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: space.lg, paddingBottom: space.xxl },
  header: { gap: space.md, marginBottom: space.md + 2 },
  count: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  arrange: { gap: space.sm },
  row: { gap },
  rowGap: { height: gap },
  waiting: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end', gap: space.xs + 1, padding: space.sm + 1, borderRadius: radius.lg, backgroundColor: 'rgba(10,10,11,0.62)' },
  status: { fontWeight: '600', fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
})
