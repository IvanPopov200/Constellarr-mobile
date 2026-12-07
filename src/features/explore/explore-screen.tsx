import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'

import { deviceRegion, getExplore, getTitle, searchCard, searchTitles, type SearchTitle, type TitleType } from '@/api/discovery'
import { Rail } from '@/features/explore/rail'
import { useApi } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { describeError } from '@/ui/errors'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { Segmented } from '@/ui/segmented'
import { SkeletonPosters } from '@/ui/skeleton'

const region = deviceRegion()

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
  const queries = useQueryClient()
  const router = useRouter()
  const [type, setType] = useState<TitleType>('movie')
  const [opening, setOpening] = useState<string>()
  const results = useQuery({ queryKey: ['explore', 'search', type, text], queryFn: ({ signal }) => searchTitles(client, type, text, signal) })

  // Search hits carry an IMDb ID; the title page is keyed by TMDB ID, which /explore/title resolves (Constellarr-backlog#31).
  const open = async (hit: SearchTitle) => {
    setOpening(hit.imdbId)
    try {
      const view = await queries.fetchQuery({ queryKey: ['explore', 'title', type, hit.imdbId], queryFn: ({ signal }) => getTitle(client, type, hit.imdbId, signal) })
      queries.setQueryData(['explore', 'picked', type, view.tmdbId], searchCard(hit, type, view))
      router.push(routes.exploreTitle(type, view.tmdbId))
    } catch (error) {
      const problem = describeError(error)
      Alert.alert(problem.title, problem.note)
    } finally {
      setOpening(undefined)
    }
  }

  return (
    <Screen>
      <Segmented
        options={[
          { value: 'movie', label: 'Movies' },
          { value: 'tv', label: 'TV' },
        ]}
        value={type}
        onChange={setType}
      />
      <QueryView query={results} empty={{ when: (hits) => hits.length === 0, title: 'No matches', note: `Nothing on ${type === 'movie' ? 'movies' : 'TV'} matches “${text}”.` }}>
        {(hits) => (
          <List>
            {hits.map((hit) => (
              <ListRow
                key={hit.imdbId}
                title={hit.title}
                subtitle={[hit.year || null, hit.totalSeasons ? `${hit.totalSeasons} seasons` : null].filter(Boolean).join(' · ')}
                leading={<Poster src={hit.poster} title={hit.title} kind={type} width={40} />}
                trailing={opening === hit.imdbId ? <ActivityIndicator color={colors.mutedForeground} /> : undefined}
                chevron
                disabled={opening !== undefined}
                onPress={() => open(hit)}
              />
            ))}
          </List>
        )}
      </QueryView>
    </Screen>
  )
}

export function ExploreScreen() {
  const client = useApi()
  const [search, setSearch] = useState('')
  const text = useSettled(search.trim())
  const explore = useQuery({ queryKey: ['explore', 'rows', region], queryFn: ({ signal }) => getExplore(client, region, signal) })
  return (
    <>
      <Stack.SearchBar placeholder="Search movies and TV" onChangeText={(event) => setSearch(event.nativeEvent.text)} onCancelButtonPress={() => setSearch('')} />
      {text ? (
        <SearchResults text={text} />
      ) : (
        <Screen onRefresh={explore.refetch}>
          <QueryView query={explore} loading={<SkeletonPosters count={6} />} empty={{ when: (data) => data.rows.length === 0, title: 'Nothing to explore yet', note: 'TMDB lists appear here once the server has loaded them.' }}>
            {(data) => (
              <View style={{ gap: space.xl }}>
                {data.rows.map((row) => (
                  <Rail key={row.id} row={row} />
                ))}
              </View>
            )}
          </QueryView>
        </Screen>
      )}
    </>
  )
}
