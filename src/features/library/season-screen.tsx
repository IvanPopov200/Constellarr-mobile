import { Stack, useLocalSearchParams } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import type { Episode, Series } from '@/api/tv'
import { useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes, type ManageTarget } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { failureText } from '@/ui/transfer-failure'

import { bestFile, episodeState, episodeStatus, seasonLabel, usableFiles } from './library-model'
import { useSeries } from './queries'
import { FailedDownload, ManageRow, PlayIcon, Section } from './title-parts'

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
  const write = useSession().can('library.write')
  const episodes = (series.episodes ?? []).filter((episode) => episode.season === season).sort((a, b) => a.number - b.number)
  const failed = episodes.filter((episode) => episodeState(episode) === 'failed')
  const target: ManageTarget = { kind: 'season', id: series.id, season }
  if (episodes.length === 0) return <EmptyState title="No episodes in this season" note="The series may have been refreshed since this page opened." />
  return (
    <>
      {failed.length > 0 && <FailedDownload reason={failureText(failed.find((episode) => episode.error)?.error) || 'A download in this season could not complete.'} target={target} write={write} />}
      <Section title={series.metadata.title}>
        <List>
          {episodes.map((episode) => (
            <EpisodeRow key={episode.id} series={series} episode={episode} />
          ))}
        </List>
      </Section>
      {write && <ManageRow target={target} write title={seasonLabel(season)} note={`${episodes.filter((episode) => usableFiles(episode.files).length > 0).length} of ${episodes.length} episodes`} />}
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
