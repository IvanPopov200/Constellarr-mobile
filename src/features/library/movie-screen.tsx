import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import type { Movie } from '@/api/movies'
import { useSession } from '@/session/session'
import { useBackdrop } from '@/ui/backdrop'
import { Button } from '@/ui/button'
import { formatBytes, formatDuration } from '@/ui/format'
import { QueryView } from '@/ui/query-view'
import { routes, type ManageTarget } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { Plot, TitleHero } from '@/ui/title-hero'
import { failureText } from '@/ui/transfer-failure'
import { progressOf, useWatching } from '@/ui/watching'

import { bestFile, liveProgress, movieState, movieStatus } from './library-model'
import { useLiveProgress, useMovie } from './queries'
import { Credits, FailedDownload, ManageAction, ManageRow, PlayButton } from './title-parts'

export function MovieScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const movie = useMovie(id)
  const percents = useLiveProgress(movie.data ? [movie.data] : undefined, movie.dataUpdatedAt)
  const title = movie.data?.metadata.title ?? ''
  return (
    <Screen onRefresh={movie.refetch} top="floating" bleedTop={Boolean(movie.data)}>
      <Stack.Screen options={{ title, headerRight: movie.data && (() => <ManageAction target={{ kind: 'movie', id }} title={title} />) }} />
      <QueryView query={movie}>{(data) => <MovieDetail movie={data} progress={liveProgress(data, percents)} />}</QueryView>
    </Screen>
  )
}

// Play first, then the story and the people; everything about the file sits behind one row.
function MovieDetail({ movie, progress }: { movie: Movie; progress?: number }) {
  const router = useRouter()
  const write = useSession().can('library.write')
  const watching = useWatching()
  const { metadata, files } = movie
  const backdrop = useBackdrop('movie', metadata.imdbId)
  const title = metadata.title || 'Untitled'
  const best = bestFile(files)
  const state = movieState(movie)
  const status = movieStatus({ ...movie, progress })
  const target: ManageTarget = { kind: 'movie', id: movie.id }
  const { year, runtime, certification, genres } = metadata
  return (
    <>
      <TitleHero
        backdrop={backdrop}
        poster={metadata.poster}
        kind="movie"
        title={title}
        facts={[year > 0 && String(year), runtime > 0 && formatDuration(runtime * 60), certification !== 'N/A' && certification, genres?.[0]]}
        rating={metadata.rating}
        status={state === 'failed' || (best && ['downloaded', 'upgrade', 'unmonitored'].includes(state)) ? null : status}
        progress={movie.status === 'downloading' ? progress : undefined}
      />
      {best ? (
        <PlayButton target={{ kind: 'movie', id: movie.id }} title={title} watched={progressOf(watching.data, movie.id)} />
      ) : (
        write && (state === 'missing' || state === 'soon' || state === 'unmonitored') && <Button label="Choose a release" pill onPress={() => router.push(routes.manage(target, { releases: true }))} />
      )}
      {state === 'failed' && <FailedDownload reason={failureText(movie.error)} target={target} write={write} />}
      <Plot text={metadata.plot} />
      <Credits {...metadata} />
      <ManageRow target={target} write={write} title={best ? 'In your library' : 'Not in your library yet'} note={best ? [best.quality, formatBytes(best.size)].filter(Boolean).join(' · ') : 'Releases and history'} />
    </>
  )
}
