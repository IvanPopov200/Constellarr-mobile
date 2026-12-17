import { Stack, useLocalSearchParams } from 'expo-router'

import { grabTvRelease, searchTvReleases, type Episode, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { statuses } from '@/ui/status'
import { failureText } from '@/ui/transfer-failure'

import { bestFile, episodeCode, episodeState, episodeStatus, usableFiles } from './library-model'
import { useSeries, useSeriesHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { SubtitlesSection } from './subtitles-section'
import { FileSection, HistorySection, PlayButton, Section, TitleHero } from './title-parts'

export function EpisodeScreen() {
  const { id, episodeId, releases } = useLocalSearchParams<{ id: string; episodeId: string; releases?: string }>()
  const series = useSeries(id)
  const episode = series.data?.episodes?.find((item) => item.id === episodeId)
  return (
    <Screen onRefresh={series.refetch} bleedTop={Boolean(episode)}>
      <Stack.Screen options={{ title: episode ? episodeCode(episode) : '', headerLargeTitle: false }} />
      <QueryView query={series}>
        {(data) =>
          episode ? (
            <EpisodeDetail series={data} episode={episode} openReleases={releases === '1'} />
          ) : (
            <EmptyState title="This episode is no longer listed" note="The series may have been refreshed or removed it." />
          )
        }
      </QueryView>
    </Screen>
  )
}

function EpisodeDetail({ series, episode, openReleases }: { series: Series; episode: Episode; openReleases: boolean }) {
  const api = useApi()
  const { can } = useSession()
  const history = useSeriesHistory(series.id)
  const write = can('library.write')
  const files = episode.files ?? []
  const best = bestFile(files)
  const title = episode.title || `Episode ${episode.number}`
  const target = { season: episode.season, episode: episode.number }
  const state = episodeState(episode)
  const failed = state === 'failed'
  const reason = failureText(episode.error)

  return (
    <>
      <TitleHero
        poster={series.metadata.poster}
        kind="tv"
        title={title}
        facts={[series.metadata.title, episodeCode(episode), episode.airDate && formatDate(episode.airDate)]}
        rating={episode.rating}
        status={failed && reason ? statuses.failed() : episodeStatus(episode)}
      />
      {best && <PlayButton target={{ kind: 'episode', seriesId: series.id, episodeId: episode.id }} title={title} />}
      {failed && (
        <Callout tone="danger" title="Download failed">
          {reason || 'The download could not complete.'}
        </Callout>
      )}
      {write && (
        <Section title="Releases">
          <ReleaseSearch
            label={failed ? 'Choose another release' : state === 'upgrade' ? 'Find an upgrade' : 'Choose a release'}
            root="tv"
            search={() => searchTvReleases(api, series.id, target)}
            grab={(release) => grabTvRelease(api, series.id, target, release)}
            hasFiles={usableFiles(files).length > 0}
            variant={failed && !best ? 'primary' : 'outline'}
            autoSearch={openReleases}
          />
        </Section>
      )}
      {files.length > 0 && <FileSection kind="episode" id={episode.id} files={files} />}
      {best && <SubtitlesSection kind="episode" id={episode.id} />}
      <HistorySection query={history} only={(entry) => entry.episodeId === episode.id} />
    </>
  )
}
