import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams } from 'expo-router'

import { autoSearchTv, grabTvRelease, monitorEpisodes, searchTvReleases, type Episode, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { List } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'

import { autoSearchWarning, bestFile, episodeCode, episodeStatus, episodesMonitorWarning, usableFiles } from './library-model'
import { patchEpisodes, useSeries, useSeriesHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { SubtitlesSection } from './subtitles-section'
import { Failure, FileSection, HistorySection, PlayButton, Section, SwitchRow, TitleHero } from './title-parts'

export function EpisodeScreen() {
  const { id, episodeId } = useLocalSearchParams<{ id: string; episodeId: string }>()
  const series = useSeries(id)
  const episode = series.data?.episodes?.find((item) => item.id === episodeId)
  return (
    <Screen onRefresh={series.refetch}>
      <Stack.Screen options={{ title: episode ? episodeCode(episode) : '', headerLargeTitle: false }} />
      <QueryView query={series}>
        {(data) => (episode ? <EpisodeDetail series={data} episode={episode} /> : <EmptyState title="This episode is no longer listed" note="The series may have been refreshed or removed it." />)}
      </QueryView>
    </Screen>
  )
}

function EpisodeDetail({ series, episode }: { series: Series; episode: Episode }) {
  const api = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const history = useSeriesHistory(series.id)
  const write = can('library.write')
  const files = episode.files ?? []
  const best = bestFile(files)
  const title = episode.title || `Episode ${episode.number}`
  const target = { season: episode.season, episode: episode.number }

  const monitor = useMutation({
    mutationFn: (value: boolean) => monitorEpisodes(api, series.id, { episodeIds: [episode.id] }, value),
    onMutate: (value) => patchEpisodes(queries, series.id, (item) => item.id === episode.id, value),
    onError: () => queries.setQueryData(['tv', 'detail', series.id], series),
    onSettled: () => queries.invalidateQueries({ queryKey: ['tv'] }),
  })

  const setMonitored = (value: boolean) => {
    const warning = episodesMonitorWarning(`${series.metadata.title} ${episodeCode(episode)}`, series.monitored, value)
    if (!warning) return monitor.mutate(value)
    confirm({ title: `Monitor ${episodeCode(episode)}?`, message: warning, confirmLabel: 'Monitor', destructive: false, action: async () => monitor.mutate(value) })
  }

  return (
    <>
      <TitleHero
        poster={series.metadata.poster}
        kind="tv"
        title={title}
        facts={[series.metadata.title, episodeCode(episode), episode.airDate && formatDate(episode.airDate), (episode.rating ?? 0) > 0 && `IMDb ${episode.rating?.toFixed(1)}`]}
        status={episodeStatus(episode)}
      />
      {best && <PlayButton target={{ kind: 'episode', seriesId: series.id, episodeId: episode.id }} title={title} />}
      {write && (
        <List>
          <SwitchRow title="Monitored" subtitle={series.monitored ? undefined : 'The series itself is not monitored'} value={episode.monitored} onChange={setMonitored} />
        </List>
      )}
      <Failure title="Monitoring was not changed" error={monitor.error} />
      {write && (
        <Section title="Releases">
          <ReleaseSearch
            label="Choose a release"
            root="tv"
            search={() => searchTvReleases(api, series.id, target)}
            grab={(release) => grabTvRelease(api, series.id, target, release)}
            automatic={{
              title: `Search automatically for ${episodeCode(episode)}?`,
              message: autoSearchWarning(`${series.metadata.title} ${episodeCode(episode)}`, 'episode', usableFiles(files).length > 0),
              primary: !best,
              run: () => autoSearchTv(api, series.id, target),
            }}
          />
        </Section>
      )}
      {files.length > 0 && <FileSection kind="episode" id={episode.id} files={files} />}
      {best && <SubtitlesSection kind="episode" id={episode.id} />}
      <HistorySection query={history} only={(entry) => entry.episodeId === episode.id} />
    </>
  )
}
