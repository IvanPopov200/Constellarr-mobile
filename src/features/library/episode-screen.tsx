import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import type { Episode, Series } from '@/api/tv'
import { useSession } from '@/session/session'
import { useBackdrop } from '@/ui/backdrop'
import { Button } from '@/ui/button'
import { EmptyState } from '@/ui/empty-state'
import { formatBytes, formatDate } from '@/ui/format'
import { QueryView } from '@/ui/query-view'
import { routes, type ManageTarget } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { TitleHero } from '@/ui/title-hero'
import { failureText } from '@/ui/transfer-failure'
import { progressOf, useWatching } from '@/ui/watching'

import { bestFile, episodeCode, episodeState, episodeStatus } from './library-model'
import { useSeries } from './queries'
import { FailedDownload, ManageAction, ManageRow, PlayButton } from './title-parts'

export function EpisodeScreen() {
  const { id, episodeId } = useLocalSearchParams<{ id: string; episodeId: string }>()
  const series = useSeries(id)
  const episode = series.data?.episodes?.find((item) => item.id === episodeId)
  const title = episode ? episodeCode(episode) : ''
  return (
    <Screen onRefresh={series.refetch} top="floating" bleedTop={Boolean(episode)}>
      <Stack.Screen options={{ title, headerRight: episode && (() => <ManageAction target={{ kind: 'episode', id, episodeId }} title={title} />) }} />
      <QueryView query={series}>{(data) => (episode ? <EpisodeDetail series={data} episode={episode} /> : <EmptyState title="This episode is no longer listed" note="The series may have been refreshed or removed it." />)}</QueryView>
    </Screen>
  )
}

function EpisodeDetail({ series, episode }: { series: Series; episode: Episode }) {
  const router = useRouter()
  const write = useSession().can('library.write')
  const watching = useWatching()
  const backdrop = useBackdrop('tv', series.metadata.imdbId)
  const best = bestFile(episode.files)
  const title = episode.title || `Episode ${episode.number}`
  const state = episodeState(episode)
  const target: ManageTarget = { kind: 'episode', id: series.id, episodeId: episode.id }
  return (
    <>
      <TitleHero
        backdrop={backdrop}
        poster={series.metadata.poster}
        kind="tv"
        title={title}
        facts={[series.metadata.title, episodeCode(episode), episode.airDate && formatDate(episode.airDate)]}
        rating={episode.rating}
        status={state === 'failed' || (best && ['downloaded', 'upgrade', 'unmonitored'].includes(state)) ? null : episodeStatus(episode)}
      />
      {best ? (
        <PlayButton target={{ kind: 'episode', seriesId: series.id, episodeId: episode.id }} title={title} watched={progressOf(watching.data, series.id, episode.id)} />
      ) : (
        write && (state === 'missing' || state === 'soon' || state === 'unmonitored') && <Button label="Choose a release" pill onPress={() => router.push(routes.manage(target, { releases: true }))} />
      )}
      {state === 'failed' && <FailedDownload reason={failureText(episode.error)} target={target} write={write} />}
      <ManageRow target={target} write={write} title={best ? 'In your library' : 'Not in your library yet'} note={best ? [best.quality, formatBytes(best.size)].filter(Boolean).join(' · ') : 'Releases and history'} />
    </>
  )
}
