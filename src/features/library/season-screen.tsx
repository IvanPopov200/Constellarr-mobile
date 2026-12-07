import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { autoSearchTv, grabTvRelease, monitorEpisodes, searchTvReleases, type Episode, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

import { autoSearchWarning, bestFile, episodeState, episodeStatus, episodesMonitorWarning, seasonLabel, usableFiles } from './library-model'
import { patchEpisodes, useSeries } from './queries'
import { ReleaseSearch } from './release-search'
import { Failure, PlayIcon, Section, SwitchRow } from './title-parts'

export function SeasonScreen() {
  const { id, season } = useLocalSearchParams<{ id: string; season: string }>()
  const number = Number(season)
  const series = useSeries(id)
  return (
    <Screen onRefresh={series.refetch}>
      <Stack.Screen options={{ title: Number.isInteger(number) ? seasonLabel(number) : 'Season', headerLargeTitle: false }} />
      <QueryView query={series}>{(data) => <SeasonDetail series={data} season={number} />}</QueryView>
    </Screen>
  )
}

function SeasonDetail({ series, season }: { series: Series; season: number }) {
  const api = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const episodes = (series.episodes ?? []).filter((episode) => episode.season === season).sort((a, b) => a.number - b.number)
  const monitored = episodes.length > 0 && episodes.every((episode) => episode.monitored)
  const hasFiles = episodes.some((episode) => usableFiles(episode.files).length > 0)
  const write = can('library.write')
  const target = { season, episode: 0 }

  const monitor = useMutation({
    mutationFn: (value: boolean) => monitorEpisodes(api, series.id, { season }, value),
    onMutate: (value) => patchEpisodes(queries, series.id, (episode) => episode.season === season, value),
    onError: () => queries.setQueryData(['tv', 'detail', series.id], series),
    onSettled: () => queries.invalidateQueries({ queryKey: ['tv'] }),
  })

  const setMonitored = (value: boolean) => {
    const warning = episodesMonitorWarning(`${series.metadata.title} ${seasonLabel(season)}`, series.monitored, value)
    if (!warning) return monitor.mutate(value)
    confirm({ title: `Monitor ${seasonLabel(season).toLowerCase()}?`, message: warning, confirmLabel: 'Monitor', destructive: false, action: async () => monitor.mutate(value) })
  }

  if (episodes.length === 0) return <EmptyState title="No episodes in this season" note="The series may have been refreshed since this page opened." />

  return (
    <>
      <Text variant="label" tone="mutedForeground">
        {series.metadata.title}
      </Text>
      {write && (
        <List>
          <SwitchRow title="Monitor this season" subtitle={series.monitored ? undefined : 'The series itself is not monitored'} value={monitored} onChange={setMonitored} />
        </List>
      )}
      <Failure title="Monitoring was not changed" error={monitor.error} />
      <Section title="Episodes">
        <List>
          {episodes.map((episode) => (
            <EpisodeRow key={episode.id} series={series} episode={episode} />
          ))}
        </List>
      </Section>
      {write && (
        <Section title="Releases">
          <ReleaseSearch
            label={`Choose a ${seasonLabel(season).toLowerCase()} release`}
            root="tv"
            search={() => searchTvReleases(api, series.id, target)}
            grab={(release) => grabTvRelease(api, series.id, target, release)}
            automatic={{
              title: `Search automatically for ${seasonLabel(season)}?`,
              message: autoSearchWarning(`${series.metadata.title} ${seasonLabel(season)}`, 'season', hasFiles),
              primary: true,
              run: () => autoSearchTv(api, series.id, target),
            }}
          />
        </Section>
      )}
    </>
  )
}

function EpisodeRow({ series, episode }: { series: Series; episode: Episode }) {
  const title = episode.title || `Episode ${episode.number}`
  const playable = bestFile(episode.files) !== null
  return (
    <ListRow
      title={`${episode.number}. ${title}`}
      subtitle={
        <View style={styles.line}>
          {episodeState(episode) !== 'downloaded' && <StatusLabel status={episodeStatus(episode)} />}
          <Text variant="label" tone="mutedForeground" numberOfLines={1}>
            {episode.airDate ? formatDate(episode.airDate) : 'No air date'}
          </Text>
        </View>
      }
      trailing={playable ? <PlayIcon target={{ kind: 'episode', seriesId: series.id, episodeId: episode.id }} title={title} /> : undefined}
      href={routes.episode(series.id, episode.id)}
      chevron
    />
  )
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 0 },
})
