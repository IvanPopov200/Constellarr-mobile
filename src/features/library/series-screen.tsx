import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { autoSearchTv, deleteSeries, grabTvRelease, refreshSeries, searchTvReleases, setSeriesMonitored, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { confirm } from '@/ui/confirm'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

import { autoSearchWarning, episodesMonitorWarning, refreshWarning, removalMessage, seasonLabel, seasonState, seasons, seriesStatus, statusFor, usableFiles } from './library-model'
import { useSeries, useSeriesHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { ActionRow, Failure, HistorySection, MetadataDetails, Section, SwitchRow, TitleHero } from './title-parts'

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
  const queries = useQueryClient()
  const router = useRouter()
  const history = useSeriesHistory(series.id)
  const key = ['tv', 'detail', series.id] as const
  const changed = () => queries.invalidateQueries({ queryKey: ['tv'] })

  const monitor = useMutation({
    mutationFn: (monitored: boolean) => setSeriesMonitored(api, series.id, monitored),
    onMutate: (monitored) => queries.setQueryData<Series>(key, (current) => current && { ...current, monitored }),
    onError: () => queries.setQueryData(key, series),
    onSettled: changed,
  })
  const refresh = useMutation({ mutationFn: () => refreshSeries(api, series.id), onSettled: changed })

  const title = series.metadata.title || 'Untitled'
  const episodes = series.episodes ?? []
  const files = episodes.flatMap((episode) => usableFiles(episode.files))
  const grouped = seasons(episodes)
  const regular = grouped.filter(({ season }) => season > 0).length
  const write = can('library.write')
  const { year, rating } = series.metadata

  const setMonitored = (monitored: boolean) => {
    const warning = episodesMonitorWarning(`${title} and its monitored episodes`, true, monitored)
    if (!warning) return monitor.mutate(monitored)
    confirm({ title: `Monitor ${title}?`, message: warning, confirmLabel: 'Monitor', destructive: false, action: async () => monitor.mutate(monitored) })
  }

  const startRefresh = () => {
    const warning = refreshWarning(series)
    if (!warning) return refresh.mutate()
    confirm({ title: `Refresh ${title}?`, message: warning, confirmLabel: 'Refresh', destructive: false, action: async () => refresh.mutate() })
  }

  const remove = (deleteFiles: boolean) =>
    confirm({
      title: `Remove ${title}?`,
      message: removalMessage(title, files, deleteFiles, 'their subtitles and .nfo metadata files'),
      confirmLabel: deleteFiles ? 'Remove and delete' : 'Remove',
      action: async () => {
        await deleteSeries(api, series.id, deleteFiles)
        router.back()
        // Only the list: refetching the closing page would answer 404 on its way out.
        await queries.invalidateQueries({ queryKey: ['tv', 'list'] })
      },
    })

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
      {write && (
        <List>
          <SwitchRow title="Monitored" subtitle={series.monitored ? 'Constellarr looks for the episodes it monitors' : 'Constellarr leaves it alone'} value={series.monitored} onChange={setMonitored} />
          <ActionRow title="Refresh episodes and metadata" busy={refresh.isPending} onPress={startRefresh} />
        </List>
      )}
      <Failure title="Monitoring was not changed" error={monitor.error} />
      <Failure title="The series was not refreshed" error={refresh.error} />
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
            automatic={{
              title: `Search automatically for ${title}?`,
              message: autoSearchWarning(title, 'series', files.length > 0),
              primary: true,
              run: () => autoSearchTv(api, series.id, { season: -1, episode: 0 }),
            }}
          />
        </Section>
      )}
      <HistorySection query={history} />
      {write && (
        <List>
          <ListRow title="Remove from library" onPress={() => remove(false)} />
          {files.length > 0 && <ListRow title="Remove and delete files" tone="destructive" onPress={() => remove(true)} />}
        </List>
      )}
    </>
  )
}
