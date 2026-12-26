import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { deviceRegion, getExplore, searchTitles, type ExploreCard, type ExploreRow, type Explore as ExploreRows } from '@/api/discovery'
import { listMovies } from '@/api/movies'
import { listSeries } from '@/api/tv'
import { ExploreAccess, useExploreAllowed } from '@/features/explore/access'
import { cardKey, curateExplore, filterCards, topGenres, type MediaFilter } from '@/features/explore/explore-model'
import { cardHref, Rail, TopTen } from '@/features/explore/rail'
import { FeatureCard, FilteredGrid, LandscapeRail, StreamingHub } from '@/features/explore/showcase'
import { cardStatus, notSetUp } from '@/features/explore/state'
import { WatchTonight } from '@/features/explore/watch-tonight'
import { useApi } from '@/session/session'
import { space } from '@/theme/tokens'
import { ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Recommendations } from '@/ui/recommendations'
import { RoundButton } from '@/ui/round-button'
import { Screen } from '@/ui/screen'
import { SearchInput } from '@/ui/search-input'
import { useSettled } from '@/ui/settled'
import { SkeletonPosters } from '@/ui/skeleton'
import { TabHeader } from '@/ui/tab-header'

const region = deviceRegion()

const kinds: { value: MediaFilter; label: string }[] = [
  { value: 'all', label: 'For you' },
  { value: 'movie', label: 'Movies' },
  { value: 'tv', label: 'TV' },
]
const everything = kinds.map((kind) => (kind.value === 'all' ? { ...kind, label: 'All' } : kind))

export function ExploreScreen() {
  const allowed = useExploreAllowed()
  return allowed ? <Explore /> : <ExploreAccess tab="Explore" />
}

function Explore() {
  const client = useApi()
  const queries = useQueryClient()
  const [search, setSearch] = useState<string>()
  const [kind, setKind] = useState<MediaFilter>('all')
  const text = useSettled(search?.trim() ?? '')
  const explore = useQuery({ queryKey: ['explore', 'rows', region], queryFn: ({ signal }) => getExplore(client, region, signal) })
  const results = useQuery({ queryKey: ['explore', 'search', kind, text], queryFn: ({ signal }) => searchTitles(client, kind, text, signal), enabled: text !== '' })
  const searching = search !== undefined
  const refresh = () => (text ? results.refetch() : Promise.all([explore.refetch(), queries.invalidateQueries({ queryKey: ['recommendations', 'explore'] })]))

  return (
    <Screen top="none" onRefresh={refresh}>
      <View style={styles.header}>
        <TabHeader title="Explore">
          <RoundButton
            label={searching ? 'Close search' : 'Search movies and TV'}
            ios={searching ? 'xmark' : 'magnifyingglass'}
            android={searching ? 'close' : 'search'}
            onPress={() => {
              setSearch(searching ? undefined : '')
              setKind('all')
            }}
          />
        </TabHeader>
        {searching && <SearchInput value={search} onChangeText={setSearch} placeholder="Search movies and TV" busy={results.isFetching} autoFocus />}
        <ChipRow options={searching ? everything : kinds} value={kind} onChange={setKind} />
      </View>
      {text ? <Results query={results} text={text} /> : searching ? null : <Browse query={explore} kind={kind} key={kind} />}
    </Screen>
  )
}

function Results({ query, text }: { query: UseQueryResult<ExploreCard[]>; text: string }) {
  return (
    <QueryView query={query} empty={{ when: (hits) => hits.length === 0, title: 'No matches', note: `Nothing matches “${text}”.` }}>
      {(hits) => (
        <List>
          {hits.map((hit) => (
            <ListRow
              key={cardKey(hit)}
              title={hit.title}
              subtitle={[hit.mediaType === 'movie' ? 'Movie' : 'Series', hit.year, hit.rating > 0 && `★ ${hit.rating.toFixed(1)}`, cardStatus(hit)?.label].filter(Boolean).join(' · ')}
              leading={<Poster src={hit.poster} title={hit.title} kind={hit.mediaType} width={48} />}
              href={cardHref(hit)}
              chevron
              wrap
            />
          ))}
        </List>
      )}
    </QueryView>
  )
}

function Browse({ query, kind }: { query: UseQueryResult<ExploreRows>; kind: MediaFilter }) {
  const reason = query.data === undefined && notSetUp(query.error)
  if (reason) return <EmptyState title="Explore is not set up yet" note={reason} />
  return (
    <QueryView query={query} loading={<SkeletonPosters count={6} />} empty={{ when: (data) => data.rows.length === 0, title: 'Nothing to explore yet', note: 'TMDB lists appear here once the server has loaded them.' }}>
      {({ rows }) => (kind === 'all' ? <ForYou rows={rows} /> : <OneKind rows={rows} kind={kind} />)}
    </QueryView>
  )
}

function ForYou({ rows }: { rows: ExploreRow[] }) {
  const client = useApi()
  const movies = useQuery({ queryKey: ['movies', 'list'], queryFn: ({ signal }) => listMovies(client, signal) })
  const series = useQuery({ queryKey: ['tv', 'list'], queryFn: ({ signal }) => listSeries(client, signal) })
  const { feature, topTen, trendingDay, gems, streamingRows, popularMovies, popularTV, upcoming, extraRows } = curateExplore(rows)
  const rail = (id: string, title: string, cards: ExploreCard[]) => cards.length > 0 && <Rail key={id} row={{ id, title, cards }} />
  return (
    <>
      {feature && <FeatureCard card={feature} />}
      <WatchTonight movies={movies.data ?? []} series={series.data ?? []} />
      {topTen.length > 0 && <TopTen cards={topTen} />}
      <Recommendations scope="explore" />
      {rail('acclaimed', 'Critically acclaimed', gems)}
      {trendingDay.length > 0 && <LandscapeRail title="Trending today" cards={trendingDay} />}
      <StreamingHub rows={streamingRows} />
      {rail('popular-movies', 'Popular movies', popularMovies)}
      {rail('popular-tv', 'Popular series', popularTV)}
      {rail('upcoming', 'Upcoming releases', upcoming)}
      {extraRows.map((row) => (
        <Rail key={row.id} row={row} />
      ))}
    </>
  )
}

// Everything on the page of one kind, narrowed by genre.
function OneKind({ rows, kind }: { rows: ExploreRow[]; kind: MediaFilter }) {
  const [genre, setGenre] = useState('')
  const { allCards } = curateExplore(rows)
  const genres = topGenres(allCards, kind)
  const active = genres.includes(genre) ? genre : ''
  const cards = filterCards(allCards, kind, active)
  if (cards.length === 0) return <EmptyState title={`No ${kind === 'movie' ? 'movies' : 'series'} right now`} note="Search finds everything TMDB lists." />
  return (
    <>
      {genres.length > 0 && <ChipRow options={[{ value: '', label: 'All genres' }, ...genres.map((name) => ({ value: name, label: name }))]} value={active} onChange={(next) => setGenre(next === active ? '' : next)} />}
      <FilteredGrid cards={cards} />
    </>
  )
}

const styles = StyleSheet.create({ header: { gap: space.md + 2 } })
