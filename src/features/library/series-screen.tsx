import { Stack, useLocalSearchParams } from 'expo-router'

import { grabTvRelease, searchTvReleases, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

import { seasonLabel, seasonState, seasons, seriesStatus, statusFor, usableFiles } from './library-model'
import { useSeries, useSeriesHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { HistorySection, MetadataDetails, Section, TitleHero } from './title-parts'

export function SeriesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const series = useSeries(id)
  return (
    <Screen onRefresh={series.refetch} bleedTop={Boolean(series.data)}>
      <Stack.Screen options={{ title: series.data?.metadata.title ?? '', headerLargeTitle: false }} />
      <QueryView query={series}>{(data) => <SeriesDetail series={data} />}</QueryView>
    </Screen>
  )
}

function SeriesDetail({ series }: { series: Series }) {
  const api = useApi()
  const { can } = useSession()
  const history = useSeriesHistory(series.id)
  const title = series.metadata.title || 'Untitled'
  const episodes = series.episodes ?? []
  const files = episodes.flatMap((episode) => usableFiles(episode.files))
  const grouped = seasons(episodes)
  const regular = grouped.filter(({ season }) => season > 0).length
  // A partially monitored series reports status "available" once its monitored episodes finish, even when other seasons are missing.
  const incomplete = series.status !== 'available' || series.total === 0 || series.downloaded < series.total || (series.metadata.totalSeasons ?? 0) > regular
  const write = can('library.write')
  const { year, rating } = series.metadata

  return (
    <>
      <TitleHero
        poster={series.metadata.poster}
        kind="tv"
        title={title}
        facts={[year > 0 && String(year), regular > 0 && `${regular} ${regular === 1 ? 'season' : 'seasons'}`, `${series.downloaded} of ${series.total} episodes`]}
        certification={series.metadata.certification}
        rating={rating}
        status={seriesStatus(series)}
      />
      {series.metadata.plot ? <Text style={{ color: 'rgba(245,245,247,0.88)', lineHeight: 23 }}>{series.metadata.plot}</Text> : null}
      <MetadataDetails metadata={series.metadata} />
      {can('requests.write') && series.metadata.imdbId && incomplete && (
        <List>
          <ListRow title="Request seasons" href={routes.exploreTitle('tv', series.metadata.imdbId)} chevron />
        </List>
      )}
      <Section title="Seasons">
        {grouped.length === 0 ? (
          <Text tone="mutedForeground">No episodes are listed yet.</Text>
        ) : (
          <List>
            {grouped.map(({ season, episodes: list }) => (
              <ListRow
                key={season}
                title={seasonLabel(season)}
                subtitle={`${list.filter((episode) => usableFiles(episode.files).length > 0).length} of ${list.length} episodes`}
                trailing={<StatusLabel status={statusFor(seasonState(list))} />}
                href={routes.season(series.id, season)}
                chevron
              />
            ))}
          </List>
        )}
      </Section>
      {write && (
        <Section title="Releases">
          <ReleaseSearch
            label="Choose a whole-series release"
            root="tv"
            search={() => searchTvReleases(api, series.id, { season: -1, episode: 0 })}
            grab={(release) => grabTvRelease(api, series.id, { season: -1, episode: 0 }, release)}
            hasFiles={files.length > 0}
          />
        </Section>
      )}
      <HistorySection query={history} />
    </>
  )
}
