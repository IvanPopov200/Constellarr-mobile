import { Stack, useLocalSearchParams } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { grabTvRelease, searchTvReleases, type Episode, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

import { bestFile, episodeState, episodeStatus, seasonLabel, usableFiles } from './library-model'
import { useSeries } from './queries'
import { ReleaseSearch } from './release-search'
import { PlayIcon, Section } from './title-parts'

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
  const episodes = (series.episodes ?? []).filter((episode) => episode.season === season).sort((a, b) => a.number - b.number)
  const hasFiles = episodes.some((episode) => usableFiles(episode.files).length > 0)
  const write = can('library.write')
  const target = { season, episode: 0 }

  if (episodes.length === 0) return <EmptyState title="No episodes in this season" note="The series may have been refreshed since this page opened." />

  return (
    <>
      <Text variant="label" tone="mutedForeground">
        {series.metadata.title}
      </Text>
      {write && (
        <Section title="Releases">
          <ReleaseSearch
            label={`Choose a ${seasonLabel(season).toLowerCase()} release`}
            root="tv"
            search={() => searchTvReleases(api, series.id, target)}
            grab={(release) => grabTvRelease(api, series.id, target, release)}
            hasFiles={hasFiles}
          />
        </Section>
      )}
      <Section title="Episodes">
        <List>
          {episodes.map((episode) => (
            <EpisodeRow key={episode.id} series={series} episode={episode} />
          ))}
        </List>
      </Section>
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
