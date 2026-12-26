import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useLocalSearchParams } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { grabMovieRelease, searchMovieReleases, type HistoryEntry, type MediaFile, type Movie } from '@/api/movies'
import { album as loadAlbum, coverPath, grabRelease, searchAlbum, type Album } from '@/api/music'
import { grabTvRelease, searchTvReleases, type Episode, type Series } from '@/api/tv'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { EmptyState } from '@/ui/empty-state'
import { formatBytes, formatDate, formatRelative } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Poster, type MediaKind } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Sheet } from '@/ui/sheet'
import { Text } from '@/ui/text'

import { bestFile, episodeCode, episodeState, episodeStatus, movieState, movieStatus, seasonLabel, seriesState, seriesStatus, usableFiles } from './library-model'
import { albumStatus } from './music'
import { useMovie, useMovieHistory, useSeries, useSeriesHistory } from './queries'
import { ReleaseSearch } from './release-search'
import { SubtitleList } from './subtitles-section'
import { FileList, HistoryList } from './title-parts'

type Fold = { key: string; icon: ReactNode; title: string; note: string; content?: ReactNode }

const symbol = {
  file: <Icon ios="film" android="movie" size={19} tone="mutedForeground" />,
  music: <Icon ios="music.note" android="music_note" size={19} tone="mutedForeground" />,
  subtitles: <Icon ios="captions.bubble" android="subtitles" size={19} tone="mutedForeground" />,
  history: <Icon ios="clock.arrow.circlepath" android="history" size={19} tone="mutedForeground" />,
  releases: <Icon ios="magnifyingglass" android="search" size={19} tone="mutedForeground" />,
}

// Rows that open in place, one at a time, under the title they are about. Looking for a release starts as its row opens.
function Folds({ poster, kind, title, note, folds }: { poster: string | null; kind: MediaKind; title: string; note: string; folds: (Fold | false | null)[] }) {
  const { releases } = useLocalSearchParams<{ releases?: string }>()
  const [open, setOpen] = useState(releases === '1' ? 'releases' : '')
  return (
    <Sheet title={title} note={note} leading={<Poster src={poster} title={title} kind={kind} width={44} />}>
      <View style={styles.folds}>
        {folds.map((fold) => {
          if (!fold) return null
          const expanded = open === fold.key
          return (
            <View key={fold.key} style={styles.fold}>
              <List>
                <ListRow
                  title={fold.title}
                  subtitle={fold.note}
                  leading={fold.icon}
                  trailing={fold.content ? <Icon ios={expanded ? 'chevron.up' : 'chevron.down'} android={expanded ? 'expand_less' : 'expand_more'} size={14} tone="faintForeground" /> : undefined}
                  status={fold.content ? (expanded ? 'Expanded' : 'Collapsed') : undefined}
                  onPress={fold.content ? () => setOpen(expanded ? '' : fold.key) : undefined}
                />
              </List>
              {expanded && fold.content}
            </View>
          )
        })}
      </View>
      <Text variant="label" tone="faintForeground" style={styles.elsewhere}>
        Deleting and monitoring are in the web app.
      </Text>
    </Sheet>
  )
}

const copies = (files: MediaFile[]) => {
  const best = bestFile(files)
  if (!best) return 'Not on disk'
  const more = usableFiles(files).length - 1
  return [best.quality, formatBytes(best.size), more > 0 && `${more} more ${more === 1 ? 'copy' : 'copies'}`].filter(Boolean).join(' · ')
}

const releasesFold = (title: string, content: ReactNode): Fold => ({ key: 'releases', icon: symbol.releases, title, note: 'Search your indexers and pick one yourself', content })

function historyFold(query: ReturnType<typeof useMovieHistory>, only?: (entry: HistoryEntry) => boolean): Fold {
  const last = query.data?.filter(only ?? (() => true))[0]
  return { key: 'history', icon: symbol.history, title: 'History', note: last ? `Last change ${formatRelative(last.createdAt)}` : 'What happened to it so far', content: <HistoryList query={query} only={only} /> }
}

function ManageMovie({ movie }: { movie: Movie }) {
  const api = useApi()
  const { can } = useSession()
  const history = historyFold(useMovieHistory(movie.id))
  const files = movie.files ?? []
  const best = bestFile(files)
  const state = movieState(movie)
  return (
    <Folds
      poster={movie.metadata.poster}
      kind="movie"
      title={movie.metadata.title || 'Untitled'}
      note={best ? `In your library since ${formatDate(best.importedAt)}` : movieStatus(movie).label}
      folds={[
        files.length > 0 && { key: 'file', icon: symbol.file, title: files.length > 1 ? 'Files' : 'File', note: copies(files), content: <FileList kind="movie" id={movie.id} files={files} /> },
        best && can('subtitles.read') && { key: 'subtitles', icon: symbol.subtitles, title: 'Subtitles', note: 'Beside the file, wanted and recent', content: <SubtitleList kind="movie" id={movie.id} /> },
        history,
        can('library.write') &&
          releasesFold(
            state === 'upgrade' ? 'Find an upgrade' : best || state === 'failed' ? 'Choose another release' : 'Choose a release',
            <ReleaseSearch label="Search" root="movies" search={() => searchMovieReleases(api, movie.id)} grab={(release) => grabMovieRelease(api, movie.id, release)} hasFiles={usableFiles(files).length > 0} autoSearch />,
          ),
      ]}
    />
  )
}

function ManageSeries({ series }: { series: Series }) {
  const api = useApi()
  const { can } = useSession()
  const history = historyFold(useSeriesHistory(series.id))
  const target = { season: -1, episode: 0 }
  return (
    <Folds
      poster={series.metadata.poster}
      kind="tv"
      title={series.metadata.title || 'Untitled'}
      note={`${series.downloaded} of ${series.total} episodes · ${seriesStatus(series).label}`}
      folds={[
        history,
        can('library.write') &&
          releasesFold(
            seriesState(series) === 'failed' ? 'Choose another whole-series release' : 'Choose a whole-series release',
            <ReleaseSearch label="Search" root="tv" search={() => searchTvReleases(api, series.id, target)} grab={(release) => grabTvRelease(api, series.id, target, release)} hasFiles={series.downloaded > 0} autoSearch />,
          ),
      ]}
    />
  )
}

// A season's releases, narrowed to one episode when the sheet was opened for it, until the person asks for the whole season.
function ManageSeason({ series, season, only }: { series: Series; season: number; only?: number }) {
  const api = useApi()
  const { can } = useSession()
  const episodes = (series.episodes ?? []).filter((episode) => episode.season === season)
  const [narrowed, setNarrowed] = useState(true)
  const focused = narrowed ? episodes.find((episode) => episode.number === only) : undefined
  const scope = focused ? [focused] : episodes
  const name = focused ? episodeCode(focused) : seasonLabel(season).toLowerCase()
  const target = { season, episode: focused?.number ?? 0 }
  const have = episodes.filter((episode) => usableFiles(episode.files).length > 0).length
  return (
    <Folds
      poster={series.metadata.poster}
      kind="tv"
      title={focused ? `${series.metadata.title} · ${episodeCode(focused)}` : `${series.metadata.title} · ${seasonLabel(season)}`}
      note={focused ? episodeStatus(focused).label : `${have} of ${episodes.length} episodes`}
      folds={[
        can('library.write') &&
          releasesFold(
            `${scope.some((episode) => episodeState(episode) === 'failed') ? 'Choose another' : 'Choose a'} ${name} release`,
            <>
              <ReleaseSearch
                key={target.episode}
                label="Search"
                root="tv"
                search={() => searchTvReleases(api, series.id, target)}
                grab={(release) => grabTvRelease(api, series.id, target, release)}
                hasFiles={scope.some((episode) => usableFiles(episode.files).length > 0)}
                autoSearch
              />
              {focused && <Button label={`Search all of ${seasonLabel(season).toLowerCase()} instead`} size="sm" variant="glass" onPress={() => setNarrowed(false)} />}
            </>,
          ),
      ]}
    />
  )
}

function ManageEpisode({ series, episode }: { series: Series; episode: Episode }) {
  const api = useApi()
  const { can } = useSession()
  const history = historyFold(useSeriesHistory(series.id), (entry) => entry.episodeId === episode.id)
  const files = episode.files ?? []
  const best = bestFile(files)
  const state = episodeState(episode)
  const target = { season: episode.season, episode: episode.number }
  return (
    <Folds
      poster={series.metadata.poster}
      kind="tv"
      title={episode.title || `Episode ${episode.number}`}
      note={`${series.metadata.title} · ${episodeCode(episode)}`}
      folds={[
        files.length > 0 && { key: 'file', icon: symbol.file, title: files.length > 1 ? 'Files' : 'File', note: copies(files), content: <FileList kind="episode" id={episode.id} files={files} /> },
        best && can('subtitles.read') && { key: 'subtitles', icon: symbol.subtitles, title: 'Subtitles', note: 'Beside the file, wanted and recent', content: <SubtitleList kind="episode" id={episode.id} /> },
        history,
        can('library.write') &&
          releasesFold(
            state === 'upgrade' ? 'Find an upgrade' : best || state === 'failed' ? 'Choose another release' : 'Choose a release',
            <ReleaseSearch label="Search" root="tv" search={() => searchTvReleases(api, series.id, target)} grab={(release) => grabTvRelease(api, series.id, target, release)} hasFiles={usableFiles(files).length > 0} autoSearch />,
          ),
      ]}
    />
  )
}

function ManageAlbum({ album }: { album: Album }) {
  const api = useApi()
  const { can } = useSession()
  return (
    <Folds
      poster={coverPath(album)}
      kind="music"
      title={album.title}
      note={album.artistName}
      folds={[
        { key: 'file', icon: symbol.music, title: album.size > 0 ? 'In your library' : albumStatus(album).label, note: album.size > 0 ? [album.format.toUpperCase(), formatBytes(album.size)].filter(Boolean).join(' · ') : 'Not on disk' },
        can('library.write') &&
          releasesFold(
            album.size > 0 || album.status === 'failed' ? 'Choose another release' : 'Choose a release',
            <ReleaseSearch label="Search" root="music" search={() => searchAlbum(api, album.id)} grab={(release) => grabRelease(api, album.id, release.id, !release.decision.allowed)} hasFiles={album.size > 0} autoSearch />,
          ),
      ]}
    />
  )
}

type Params = { kind: string; id: string; season?: string; episode?: string; episodeId?: string }

function MovieSheet({ id }: { id: string }) {
  return <Loaded query={useMovie(id)}>{(movie) => <ManageMovie movie={movie} />}</Loaded>
}

function SeriesSheet({ kind, id, season, episode, episodeId }: Params) {
  const query = useSeries(id)
  return (
    <Loaded query={query}>
      {(series) => {
        if (kind === 'series') return <ManageSeries series={series} />
        if (kind === 'season') return <ManageSeason series={series} season={Number(season)} only={episode ? Number(episode) : undefined} />
        const found = series.episodes?.find((item) => item.id === episodeId)
        return found ? <ManageEpisode series={series} episode={found} /> : <Gone />
      }}
    </Loaded>
  )
}

function AlbumSheet({ id }: { id: string }) {
  const api = useApi()
  return <Loaded query={useQuery({ queryKey: ['music', 'album', id], queryFn: ({ signal }) => loadAlbum(api, id, signal) })}>{(album) => <ManageAlbum album={album} />}</Loaded>
}

function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data)
  return (
    <Sheet title="Manage">
      <QueryView query={query}>{() => null}</QueryView>
    </Sheet>
  )
}

const Gone = () => (
  <Sheet title="Manage">
    <EmptyState title="This is no longer listed" note="The library changed since this page opened." />
  </Sheet>
)

// Everything about a title's files, away from the page that plays it: the file, its subtitles, its history, and other releases.
export function ManageScreen() {
  const params = useLocalSearchParams<Params>()
  if (params.kind === 'movie') return <MovieSheet id={params.id} />
  if (params.kind === 'album') return <AlbumSheet id={params.id} />
  return <SeriesSheet {...params} />
}

const styles = StyleSheet.create({
  folds: { gap: space.md },
  fold: { gap: space.md },
  elsewhere: { textAlign: 'center' },
})
