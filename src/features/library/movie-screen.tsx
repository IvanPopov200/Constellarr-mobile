import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'

import { autoSearchMovie, deleteMovie, grabMovieRelease, refreshMovie, searchMovieReleases, setMovieMonitored, type Movie } from '@/api/movies'
import { useApi, useSession } from '@/session/session'
import { confirm } from '@/ui/confirm'
import { formatDuration } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { Text } from '@/ui/text'

import { autoSearchWarning, bestFile, liveProgress, movieMonitorWarning, movieStatus, removalMessage, usableFiles } from './library-model'
import { useLiveProgress, useMovie, useMovieHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { SubtitlesSection } from './subtitles-section'
import { ActionRow, Failure, FileSection, HistorySection, MetadataDetails, PlayButton, Section, SwitchRow, TitleHero } from './title-parts'

export function MovieScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const movie = useMovie(id)
  const percents = useLiveProgress(movie.data ? [movie.data] : undefined, movie.dataUpdatedAt)
  return (
    <Screen onRefresh={movie.refetch} bleedTop={Boolean(movie.data)}>
      <Stack.Screen options={{ title: movie.data?.metadata.title ?? '', headerLargeTitle: false }} />
      <QueryView query={movie}>{(data) => <MovieDetail movie={data} progress={liveProgress(data, percents)} />}</QueryView>
    </Screen>
  )
}

function MovieDetail({ movie, progress }: { movie: Movie; progress?: number }) {
  const api = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const router = useRouter()
  const history = useMovieHistory(movie.id)
  const key = ['movies', 'detail', movie.id] as const
  const changed = () => queries.invalidateQueries({ queryKey: ['movies'] })

  // Monitoring is one flag, so the switch moves at once and moves back if the server refuses.
  const monitor = useMutation({
    mutationFn: (monitored: boolean) => setMovieMonitored(api, movie.id, monitored),
    onMutate: (monitored) => queries.setQueryData<Movie>(key, (current) => current && { ...current, monitored }),
    onError: () => queries.setQueryData(key, movie),
    onSettled: changed,
  })
  const refresh = useMutation({ mutationFn: () => refreshMovie(api, movie.id), onSettled: changed })

  const title = movie.metadata.title || 'Untitled'
  const files = movie.files ?? []
  const usable = usableFiles(files)
  const best = bestFile(files)
  const write = can('library.write')
  const { year, runtime, certification, rating } = movie.metadata

  const setMonitored = (monitored: boolean) => {
    const warning = movieMonitorWarning(movie, monitored)
    if (!warning) return monitor.mutate(monitored)
    confirm({ title: `Monitor ${title}?`, message: warning, confirmLabel: 'Monitor', destructive: false, action: async () => monitor.mutate(monitored) })
  }

  const remove = (deleteFiles: boolean) =>
    confirm({
      title: `Remove ${title}?`,
      message: removalMessage(title, usable, deleteFiles),
      confirmLabel: deleteFiles ? 'Remove and delete' : 'Remove',
      action: async () => {
        await deleteMovie(api, movie.id, deleteFiles)
        router.back()
        // Only the list: refetching the closing page would answer 404 on its way out.
        await queries.invalidateQueries({ queryKey: ['movies', 'list'] })
      },
    })

  return (
    <>
      <TitleHero
        poster={movie.metadata.poster}
        kind="movie"
        title={title}
        facts={[year > 0 && String(year), runtime > 0 && formatDuration(runtime * 60)]}
        certification={certification}
        rating={rating}
        status={movieStatus({ ...movie, progress })}
        progress={movie.status === 'downloading' ? progress : undefined}
      />
      {best && <PlayButton target={{ kind: 'movie', id: movie.id }} title={title} />}
      {movie.metadata.plot ? <Text style={{ color: 'rgba(245,245,247,0.88)', lineHeight: 23 }}>{movie.metadata.plot}</Text> : null}
      <MetadataDetails metadata={movie.metadata} />
      {write && (
        <List>
          <SwitchRow title="Monitored" subtitle={movie.monitored ? 'Constellarr looks for it and its upgrades' : 'Constellarr leaves it alone'} value={movie.monitored} onChange={setMonitored} />
          <ActionRow title="Refresh metadata" busy={refresh.isPending} onPress={() => refresh.mutate()} />
        </List>
      )}
      <Failure title="Monitoring was not changed" error={monitor.error} />
      <Failure title="Metadata was not refreshed" error={refresh.error} />
      {write && (
        <Section title="Releases">
          <ReleaseSearch
            label="Choose a release"
            root="movies"
            search={() => searchMovieReleases(api, movie.id)}
            grab={(release) => grabMovieRelease(api, movie.id, release)}
            automatic={{
              title: `Search automatically for ${title}?`,
              message: autoSearchWarning(title, 'movie', usable.length > 0),
              primary: !best,
              run: () => autoSearchMovie(api, movie.id),
            }}
          />
        </Section>
      )}
      {files.length > 0 && <FileSection kind="movie" id={movie.id} files={files} />}
      {best && <SubtitlesSection kind="movie" id={movie.id} />}
      <HistorySection query={history} />
      {write && (
        <List>
          <ListRow title="Remove from library" onPress={() => remove(false)} />
          {usable.length > 0 && <ListRow title="Remove and delete files" tone="destructive" onPress={() => remove(true)} />}
        </List>
      )}
    </>
  )
}
