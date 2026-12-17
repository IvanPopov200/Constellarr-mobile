import { Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { grabTvRelease, searchTvReleases, type Episode, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { failureText } from '@/ui/transfer-failure'

import { bestFile, episodeCode, episodeState, episodeStatus, seasonLabel, usableFiles } from './library-model'
import { useSeries } from './queries'
import { ReleaseSearch } from './release-search'
import { PlayIcon, Section } from './title-parts'

export function SeasonScreen() {
  const { id, season, releases, episode } = useLocalSearchParams<{ id: string; season: string; releases?: string; episode?: string }>()
  const number = Number(season)
  const requestedEpisode = episode ? Number(episode) : NaN
  const series = useSeries(id)
  return (
    <Screen onRefresh={series.refetch}>
      <Stack.Screen options={{ title: Number.isInteger(number) ? seasonLabel(number) : 'Season', headerLargeTitle: false }} />
      <QueryView query={series}>
        {(data) => (
          <SeasonDetail
            key={`${number}:${Number.isInteger(requestedEpisode) && requestedEpisode > 0 ? requestedEpisode : ''}`}
            series={data}
            season={number}
            openReleases={releases === '1'}
            initialEpisode={Number.isInteger(requestedEpisode) && requestedEpisode > 0 ? requestedEpisode : null}
          />
        )}
      </QueryView>
    </Screen>
  )
}

function SeasonDetail({ series, season, openReleases, initialEpisode }: { series: Series; season: number; openReleases: boolean; initialEpisode: number | null }) {
  const api = useApi()
  const { can } = useSession()
  const episodes = (series.episodes ?? []).filter((episode) => episode.season === season).sort((a, b) => a.number - b.number)
  const [scopedEpisode, setScopedEpisode] = useState<number | null>(() =>
    initialEpisode !== null && episodes.some((episode) => episode.number === initialEpisode) ? initialEpisode : null,
  )
  const focusedEpisode = scopedEpisode !== null ? episodes.find((episode) => episode.number === scopedEpisode) : undefined
  const failedEpisodes = episodes.filter((episode) => episodeState(episode) === 'failed')
  const failed = focusedEpisode ? episodeState(focusedEpisode) === 'failed' : failedEpisodes.length > 0
  const reason = failureText(focusedEpisode?.error || failedEpisodes.find((episode) => episode.error)?.error)
  const hasFiles = focusedEpisode ? usableFiles(focusedEpisode.files).length > 0 : episodes.some((episode) => usableFiles(episode.files).length > 0)
  const write = can('library.write')
  const target = { season, episode: focusedEpisode ? focusedEpisode.number : 0 }
  const label = focusedEpisode
    ? `${failed ? 'Choose another' : 'Choose a'} ${episodeCode(focusedEpisode)} release`
    : `${failed ? 'Choose another' : 'Choose a'} ${seasonLabel(season).toLowerCase()} release`

  if (episodes.length === 0) return <EmptyState title="No episodes in this season" note="The series may have been refreshed since this page opened." />

  return (
    <>
      <Text variant="label" tone="mutedForeground">
        {series.metadata.title}
      </Text>
      {failed && (
        <Callout tone="danger" title="Download failed">
          {reason || 'A download in this season could not complete.'}
        </Callout>
      )}
      {write && (
        <Section title={focusedEpisode ? `${episodeCode(focusedEpisode)} releases` : 'Releases'}>
          <ReleaseSearch
            key={target.episode}
            label={label}
            root="tv"
            search={() => searchTvReleases(api, series.id, target)}
            grab={(release) => grabTvRelease(api, series.id, target, release)}
            hasFiles={hasFiles}
            variant={failed ? 'primary' : 'outline'}
            autoSearch={openReleases && (scopedEpisode === initialEpisode)}
          />
          {focusedEpisode && (
            <Button label={`Search whole ${seasonLabel(season).toLowerCase()} instead`} size="sm" variant="glass" onPress={() => setScopedEpisode(null)} />
          )}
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
