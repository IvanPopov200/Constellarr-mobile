import { Stack, useLocalSearchParams } from 'expo-router'

import { grabMovieRelease, searchMovieReleases, type Movie } from '@/api/movies'
import { useApi, useSession } from '@/session/session'
import { Callout } from '@/ui/callout'
import { formatDuration } from '@/ui/format'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { statuses } from '@/ui/status'
import { Text } from '@/ui/text'
import { failureText } from '@/ui/transfer-failure'

import { bestFile, liveProgress, movieState, movieStatus, usableFiles } from './library-model'
import { useLiveProgress, useMovie, useMovieHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { SubtitlesSection } from './subtitles-section'
import { FileSection, HistorySection, MetadataDetails, PlayButton, Section, TitleHero } from './title-parts'

export function MovieScreen() {
  const { id, releases } = useLocalSearchParams<{ id: string; releases?: string }>()
  const movie = useMovie(id)
  const percents = useLiveProgress(movie.data ? [movie.data] : undefined, movie.dataUpdatedAt)
  return (
    <Screen onRefresh={movie.refetch} bleedTop={Boolean(movie.data)}>
      <Stack.Screen options={{ title: movie.data?.metadata.title ?? '', headerLargeTitle: false }} />
      <QueryView query={movie}>{(data) => <MovieDetail movie={data} progress={liveProgress(data, percents)} openReleases={releases === '1'} />}</QueryView>
    </Screen>
  )
}

function MovieDetail({ movie, progress, openReleases }: { movie: Movie; progress?: number; openReleases: boolean }) {
  const api = useApi()
  const { can } = useSession()
  const history = useMovieHistory(movie.id)
  const title = movie.metadata.title || 'Untitled'
  const files = movie.files ?? []
  const usable = usableFiles(files)
  const best = bestFile(files)
  const write = can('library.write')
  const state = movieState(movie)
  const failed = state === 'failed'
  const reason = failureText(movie.error)
  const { year, runtime, certification, rating } = movie.metadata
  const releaseSection = write && (
    <Section title="Releases">
      <ReleaseSearch
        label={failed ? 'Choose another release' : state === 'upgrade' ? 'Find an upgrade' : 'Choose a release'}
        root="movies"
        search={() => searchMovieReleases(api, movie.id)}
        grab={(release) => grabMovieRelease(api, movie.id, release)}
        hasFiles={usable.length > 0}
        variant={failed && !best ? 'primary' : 'outline'}
        autoSearch={openReleases}
      />
    </Section>
  )
  const promoteReleases = failed || openReleases

  return (
    <>
      <TitleHero
        poster={movie.metadata.poster}
        kind="movie"
        title={title}
        facts={[year > 0 && String(year), runtime > 0 && formatDuration(runtime * 60)]}
        certification={certification}
        rating={rating}
        status={failed && reason ? statuses.failed() : movieStatus({ ...movie, progress })}
        progress={movie.status === 'downloading' ? progress : undefined}
      />
      {best && <PlayButton target={{ kind: 'movie', id: movie.id }} title={title} />}
      {failed && (
        <Callout tone="danger" title="Download failed">
          {reason || 'The download could not complete.'}
        </Callout>
      )}
      {promoteReleases && releaseSection}
      {movie.metadata.plot ? <Text style={{ color: 'rgba(245,245,247,0.88)', lineHeight: 23 }}>{movie.metadata.plot}</Text> : null}
      <MetadataDetails metadata={movie.metadata} />
      {!promoteReleases && releaseSection}
      {files.length > 0 && <FileSection kind="movie" id={movie.id} files={files} />}
      {best && <SubtitlesSection kind="movie" id={movie.id} />}
      <HistorySection query={history} />
    </>
  )
}
