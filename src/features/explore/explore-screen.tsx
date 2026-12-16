import { useQuery } from '@tanstack/react-query'
import { Stack, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { FlatList, Platform, StyleSheet, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'

import { deviceRegion, getExplore, searchTitles, type ExploreCard, type ExploreRow, type TitleType } from '@/api/discovery'
import { ExploreAccess, useExploreAllowed } from '@/features/explore/access'
import { cardHref, Rail } from '@/features/explore/rail'
import { RequestButton } from '@/features/explore/request-button'
import { cardStatus, notSetUp } from '@/features/explore/state'
import { useApi } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Billboard, ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SearchInput } from '@/ui/search-input'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'

const region = deviceRegion()
type KindFilter = 'all' | TitleType

const filterOptions: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'movie', label: 'Movies' },
  { value: 'tv', label: 'TV Series' },
]

// Waits until typing pauses so each search is one request.
function useSettled(value: string, ms = 400) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return value ? settled : ''
}

// Up to five distinct spotlight titles for the Explore hero carousel, preferring cards with widescreen backdrops.
function pickFeatured(rows: ExploreRow[]): ExploreCard[] {
  const seen = new Set<string>()
  const withBackdrop: ExploreCard[] = []
  const rest: ExploreCard[] = []
  for (const row of rows) {
    for (const card of row.cards) {
      const key = `${card.mediaType}-${card.tmdbId}`
      if (seen.has(key)) continue
      seen.add(key)
      if (card.backdrop) withBackdrop.push(card)
      else rest.push(card)
      if (withBackdrop.length >= 5) return withBackdrop
    }
  }
  return [...withBackdrop, ...rest].slice(0, 5)
}

function SpotlightCarousel({ cards }: { cards: ExploreCard[] }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const [index, setIndex] = useState(0)
  const listRef = useRef<FlatList<ExploreCard>>(null)
  const height = Math.min(436, Math.max(368, Math.round(width * 0.98)))
  const activeIndex = index < cards.length ? index : 0

  const onMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return
    const next = Math.round(event.nativeEvent.contentOffset.x / width)
    setIndex(Math.max(0, Math.min(cards.length - 1, next)))
  }

  return (
    <View style={styles.carouselWrap}>
      <FlatList
        ref={listRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        data={cards}
        keyExtractor={(card) => `${card.mediaType}-${card.tmdbId}`}
        onMomentumScrollEnd={onMomentumEnd}
        renderItem={({ item, index: cardIndex }) => {
          const href = cardHref(item)
          const meta = [item.year ? String(item.year) : null, item.mediaType === 'movie' ? 'Movie' : 'Series'].filter(Boolean).join(' · ')
          return (
            <View style={{ width }}>
              <View style={styles.slideInner}>
                <Billboard
                  eyebrow={`#${cardIndex + 1} Trending`}
                  title={item.title}
                  meta={meta}
                  summary={item.overview}
                  backdrop={item.backdrop}
                  poster={item.poster}
                  kind={item.mediaType}
                  rating={item.rating}
                  status={cardStatus(item)}
                  width={width}
                  height={height}
                  onPress={() => router.push(href)}
                  actions={
                    <View style={styles.heroAction}>
                      <Button
                        label={item.libraryId ? 'Open in library' : 'View title'}
                        size="sm"
                        pill
                        icon={<Icon ios={item.libraryId ? 'play.fill' : 'sparkles'} android={item.libraryId ? 'play_arrow' : 'auto_awesome'} size={14} tone="primaryForeground" />}
                        onPress={() => router.push(href)}
                      />
                    </View>
                  }
                />
              </View>
            </View>
          )
        }}
      />
      {cards.length > 1 && (
        <View style={styles.dots} accessibilityElementsHidden>
          {cards.map((card, dotIndex) => (
            <View key={`${card.mediaType}-${card.tmdbId}`} style={[styles.dot, dotIndex === activeIndex && styles.dotActive]} />
          ))}
        </View>
      )}
    </View>
  )
}

function SearchResults({ text }: { text: string }) {
  const client = useApi()
  const [type, setType] = useState<KindFilter>('all')
  const results = useQuery({ queryKey: ['explore', 'search', type, text], queryFn: ({ signal }) => searchTitles(client, type, text, signal) })
  return (
    <Screen onRefresh={results.refetch}>
      <Segmented options={filterOptions} value={type} onChange={setType} />
      <QueryView query={results} empty={{ when: (hits) => hits.length === 0, title: 'No matches', note: `Nothing matches “${text}”.` }}>
        {(hits) => (
          <View style={styles.rails}>
            {hits.map((hit) => {
              const status = cardStatus(hit)
              const facts = [hit.mediaType === 'movie' ? 'Movie' : 'Series', hit.year, hit.rating > 0 && `★ ${hit.rating.toFixed(1)}`, status?.label].filter(Boolean).join(' · ')
              return (
                <View key={`${hit.mediaType}-${hit.tmdbId}`} style={styles.hitMeta}>
                  <List>
                    <ListRow title={hit.title} subtitle={facts} leading={<Poster src={hit.poster} title={hit.title} kind={hit.mediaType} width={48} />} href={cardHref(hit)} chevron wrap />
                  </List>
                  <RequestButton card={hit} compact />
                </View>
              )
            })}
          </View>
        )}
      </QueryView>
    </Screen>
  )
}

export function ExploreScreen() {
  const client = useApi()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<KindFilter>('all')
  const text = useSettled(search.trim())
  const allowed = useExploreAllowed()
  const explore = useQuery({ queryKey: ['explore', 'rows', region], queryFn: ({ signal }) => getExplore(client, region, signal), enabled: allowed })
  const reason = explore.data === undefined && notSetUp(explore.error)
  if (!allowed) return <ExploreAccess />

  const filteredRows = (explore.data?.rows ?? [])
    .map((row) => ({ ...row, cards: filter === 'all' ? row.cards : row.cards.filter((card) => card.mediaType === filter) }))
    .filter((row) => row.cards.length > 0)
  const featured = pickFeatured(filteredRows)
  const showHero = !text && featured.length > 0

  return (
    <>
      <Stack.Screen options={{ title: 'Explore', headerLargeTitle: !showHero }} />
      <Stack.SearchBar placeholder="Search movies and TV" onChangeText={(event) => setSearch(event.nativeEvent.text)} onCancelButtonPress={() => setSearch('')} />
      {text ? (
        <View style={styles.flex}>
          {Platform.OS === 'web' && (
            <View style={styles.webSearch}>
              <SearchInput value={search} onChangeText={setSearch} placeholder="Search movies and TV" />
            </View>
          )}
          <SearchResults text={text} />
        </View>
      ) : (
        <Screen onRefresh={explore.refetch} bleedTop={showHero}>
          {Platform.OS === 'web' && !showHero && <SearchInput value={search} onChangeText={setSearch} placeholder="Search movies and TV" />}
          {reason ? (
            <EmptyState title="Explore is not set up yet" note={reason} />
          ) : (
            <QueryView
              query={explore}
              loading={<SkeletonPosters count={6} />}
              empty={{ when: (data) => data.rows.length === 0, title: 'Nothing to explore yet', note: 'TMDB lists appear here once the server has loaded them.' }}>
              {() => (
                <>
                  {featured.length > 0 && <SpotlightCarousel cards={featured} />}
                  {Platform.OS === 'web' && <SearchInput value={search} onChangeText={setSearch} placeholder="Search movies and TV" />}
                  <ChipRow options={filterOptions} value={filter} onChange={setFilter} />
                  {filteredRows.length === 0 ? (
                    <EmptyState
                      title={`No ${filter === 'movie' ? 'movies' : 'series'} in these lists`}
                      note="Switch back to All or use search to find a title."
                      action={<Button label="Show all" variant="outline" onPress={() => setFilter('all')} />}
                    />
                  ) : (
                    <View style={styles.rails}>
                      {filteredRows.map((row, rowIndex) => (
                        <Rail key={row.id} row={row} ranked={rowIndex === 0} />
                      ))}
                    </View>
                  )}
                </>
              )}
            </QueryView>
          )}
        </Screen>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  webSearch: { paddingHorizontal: space.lg, paddingTop: space.md },
  carouselWrap: { marginHorizontal: -space.lg },
  slideInner: { paddingHorizontal: space.lg },
  heroAction: { flex: 1 },
  dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: space.xs },
  dot: { width: 6, height: 6, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.22)' },
  dotActive: { width: 20, backgroundColor: colors.foreground },
  rails: { gap: space.xl },
  hitMeta: { gap: 3 },
})
