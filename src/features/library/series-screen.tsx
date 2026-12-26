import { Stack, useLocalSearchParams } from 'expo-router'

import type { Series } from '@/api/tv'
import { useSession } from '@/session/session'
import { useBackdrop } from '@/ui/backdrop'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { routes, type ManageTarget } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { Plot, TitleHero } from '@/ui/title-hero'
import { failureText } from '@/ui/transfer-failure'
import { episodeLabel, jellyfinTarget, progressOf, useWatching } from '@/ui/watching'

import { episodeState, seasonLabel, seasonState, seasons, seriesState, seriesStatus, statusFor, usableFiles } from './library-model'
import { useSeries } from './queries'
import { Credits, FailedDownload, ManageAction, ManageRow, PlayButton, Section } from './title-parts'

export function SeriesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const series = useSeries(id)
  const title = series.data?.metadata.title ?? ''
  return (
    <Screen onRefresh={series.refetch} top="floating" bleedTop={Boolean(series.data)}>
      <Stack.Screen options={{ title, headerRight: series.data && (() => <ManageAction target={{ kind: 'series', id }} title={title} />) }} />
      <QueryView query={series}>{(data) => <SeriesDetail series={data} />}</QueryView>
    </Screen>
  )
}

function SeriesDetail({ series }: { series: Series }) {
  const { can } = useSession()
  const write = can('library.write')
  const watched = progressOf(useWatching().data, series.id)
  const { metadata } = series
  const backdrop = useBackdrop('tv', metadata.imdbId)
  const title = metadata.title || 'Untitled'
  const episodes = series.episodes ?? []
  const grouped = seasons(episodes)
  const regular = grouped.filter(({ season }) => season > 0).length
  // A partially monitored series reports status "available" once its monitored episodes finish, even when other seasons are missing.
  const incomplete = series.status !== 'available' || series.total === 0 || series.downloaded < series.total || (metadata.totalSeasons ?? 0) > regular
  const state = seriesState(series)
  const failedEpisode = episodes.find((episode) => episodeState(episode) === 'failed' && episode.error)
  const target: ManageTarget = { kind: 'series', id: series.id }
  const next = watched.item && jellyfinTarget(watched.item)
  return (
    <>
      <TitleHero
        backdrop={backdrop}
        poster={metadata.poster}
        kind="tv"
        title={title}
        facts={[metadata.year > 0 && String(metadata.year), regular > 0 && `${regular} ${regular === 1 ? 'season' : 'seasons'}`, metadata.certification !== 'N/A' && metadata.certification, metadata.genres?.[0]]}
        rating={metadata.rating}
        status={state === 'failed' || (series.downloaded > 0 && ['downloaded', 'upgrade', 'unmonitored', 'missing'].includes(state)) ? null : seriesStatus(series)}
      />
      {next && <PlayButton target={next} title={title} label={episodeLabel(watched.item!)} watched={watched} />}
      {state === 'failed' && <FailedDownload reason={failureText(series.error || failedEpisode?.error)} target={target} write={write} />}
      <Plot text={metadata.plot} />
      <Section title="Seasons">
        {grouped.length === 0 ? (
          <Text tone="mutedForeground">No episodes are listed yet.</Text>
        ) : (
          <List>
            {grouped.map(({ season, episodes: list }) => {
              const have = list.filter((episode) => usableFiles(episode.files).length > 0).length
              return (
                <ListRow
                  key={season}
                  title={seasonLabel(season)}
                  subtitle={`${have} of ${list.length} episodes`}
                  trailing={have < list.length ? <StatusLabel status={statusFor(seasonState(list))} /> : undefined}
                  href={routes.season(series.id, season)}
                  chevron
                />
              )
            })}
          </List>
        )}
      </Section>
      {can('requests.write') && metadata.imdbId && incomplete && (
        <List>
          <ListRow title="Request more seasons" href={routes.exploreTitle('tv', metadata.imdbId)} chevron />
        </List>
      )}
      <Credits {...metadata} />
      <ManageRow target={target} write={write} title={series.downloaded > 0 ? 'In your library' : 'Not in your library yet'} note={`${series.downloaded} of ${series.total} episodes`} />
    </>
  )
}
