import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useEffect, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'

import { deviceRegion, getExplore, searchTitles } from '@/api/discovery'
import { ExploreAccess, useExploreAllowed } from '@/features/explore/access'
import { cardKey, curateExplore, filterCards, topGenres, type MediaFilter } from '@/features/explore/explore-model'
import { cardHref, Rail } from '@/features/explore/rail'
import { RequestButton } from '@/features/explore/request-button'
import { CinemaBanner, EditorialSpotlights, FilteredGrid, LandscapeRail, SpotlightCarousel, StreamingHub } from '@/features/explore/showcase'
import { cardStatus, notSetUp } from '@/features/explore/state'
import { useApi } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Recommendations } from '@/ui/recommendations'
import { Screen } from '@/ui/screen'
import { SearchInput } from '@/ui/search-input'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'

const region = deviceRegion()

const filterOptions: { value: MediaFilter; label: string }[] = [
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

function SearchResults({ text }: { text: string }) {
  const client = useApi()
  const [type, setType] = useState<MediaFilter>('all')
  const results = useQuery({ queryKey: ['explore', 'search', type, text], queryFn: ({ signal }) => searchTitles(client, type, text, signal) })

  return (
    <Screen onRefresh={results.refetch}>
      <Segmented options={filterOptions} value={type} onChange={setType} />
      <QueryView query={results} empty={{ when: (hits) => hits.length === 0, title: 'No matches', note: `Nothing matches “${text}”.` }}>
        {(hits) => {
          const topMatch = hits.find((hit) => Boolean(hit.backdrop)) ?? hits[0]
          const rest = topMatch ? hits.filter((hit) => cardKey(hit) !== cardKey(topMatch)) : hits
          return (
            <View style={styles.sections}>
              {topMatch ? <CinemaBanner card={topMatch} eyebrow="Top Match" /> : null}
              {rest.map((hit) => {
                const status = cardStatus(hit)
                const facts = [hit.mediaType === 'movie' ? 'Movie' : 'Series', hit.year, hit.rating > 0 && `★ ${hit.rating.toFixed(1)}`, status?.label].filter(Boolean).join(' · ')
                return (
                  <View key={cardKey(hit)} style={styles.hitMeta}>
                    <List>
                      <ListRow
                        title={hit.title}
                        subtitle={facts}
                        leading={<Poster src={hit.poster} title={hit.title} kind={hit.mediaType} width={48} />}
                        href={cardHref(hit)}
                        chevron
                        wrap
                      />
                    </List>
                    <RequestButton card={hit} compact />
                  </View>
                )
              })}
            </View>
          )
        }}
      </QueryView>
    </Screen>
  )
}

export function ExploreScreen() {
  const client = useApi()
  const queries = useQueryClient()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<MediaFilter>('all')
  const [genre, setGenre] = useState('')
  const text = useSettled(search.trim())
  const allowed = useExploreAllowed()
  const explore = useQuery({ queryKey: ['explore', 'rows', region], queryFn: ({ signal }) => getExplore(client, region, signal), enabled: allowed })
  const reason = explore.data === undefined && notSetUp(explore.error)
  if (!allowed) return <ExploreAccess />

  const rows = explore.data?.rows ?? []
  const curated = curateExplore(rows)
  const genres = topGenres(curated.allCards, filter)
  const activeGenre = genres.includes(genre) ? genre : ''
  const isFiltered = filter !== 'all' || Boolean(activeGenre)
  const filtered = filterCards(curated.allCards, filter, activeGenre)
  const filteredLabel = [activeGenre, filter === 'movie' ? 'Movies' : filter === 'tv' ? 'TV Series' : 'Titles'].filter(Boolean).join(' ')
  const showHero = !text && !isFiltered && curated.heroSlides.length > 0

  const refresh = () => Promise.all([explore.refetch(), queries.invalidateQueries({ queryKey: ['recommendations', 'explore'] })])

  const genreOptions = [{ value: '', label: 'All genres' }, ...genres.map((name) => ({ value: name, label: name }))]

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
        <Screen onRefresh={refresh} bleedTop={showHero}>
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
                  {showHero && <SpotlightCarousel slides={curated.heroSlides} />}
                  {Platform.OS === 'web' && showHero && <SearchInput value={search} onChangeText={setSearch} placeholder="Search movies and TV" />}
                  <View style={styles.filters}>
                    <ChipRow options={filterOptions} value={filter} onChange={setFilter} />
                    {genres.length > 0 && <ChipRow options={genreOptions} value={activeGenre} onChange={(next) => setGenre(next === activeGenre ? '' : next)} />}
                  </View>

                  {isFiltered ? (
                    filtered.length === 0 ? (
                      <EmptyState
                        title={`No ${filteredLabel.toLowerCase()} right now`}
                        note="Reset filters or search TMDB directly above."
                        action={
                          <Button
                            label="Reset filters"
                            variant="outline"
                            onPress={() => {
                              setFilter('all')
                              setGenre('')
                            }}
                          />
                        }
                      />
                    ) : (
                      <FilteredGrid
                        label={filteredLabel}
                        cards={filtered}
                        onReset={() => {
                          setFilter('all')
                          setGenre('')
                        }}
                      />
                    )
                  ) : (
                    <View style={styles.sections}>
                      {curated.topTen.length > 0 && <Rail row={{ id: 'top-ten', title: 'Top 10 This Week', cards: curated.topTen }} ranked />}
                      <Recommendations scope="explore" />
                      {curated.gems.length > 0 && <Rail row={{ id: 'acclaimed', title: 'Critically Acclaimed', cards: curated.gems }} />}
                      {curated.trendingDay.length > 0 && <LandscapeRail title="Trending Today" cards={curated.trendingDay} />}
                      <EditorialSpotlights items={curated.duo} />
                      <StreamingHub rows={curated.streamingRows} />
                      {curated.popularMovies.length > 0 && <Rail row={{ id: 'popular-movies', title: 'Popular Movies', cards: curated.popularMovies }} />}
                      {curated.upcomingLead && <CinemaBanner card={curated.upcomingLead} eyebrow="Coming Soon Spotlight" />}
                      {curated.upcomingRest.length > 0 && <Rail row={{ id: 'upcoming', title: 'Upcoming Releases', cards: curated.upcomingRest }} />}
                      {curated.popularTV.length > 0 && <Rail row={{ id: 'popular-tv', title: 'Popular Series', cards: curated.popularTV }} />}
                      {curated.extraRows.map((row) => (
                        <Rail key={row.id} row={row} />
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
  filters: { gap: space.sm },
  sections: { gap: space.xl },
  hitMeta: { gap: 3 },
})
