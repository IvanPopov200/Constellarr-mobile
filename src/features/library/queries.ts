import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'

import type { ServerEvent } from '@/api/events'
import { getMovie, listMovies, movieHistory, type Movie } from '@/api/movies'
import { subtitleDetail, videoStreams, type VideoKind } from '@/api/subtitles'
import { getSeries, listSeries, seriesHistory, type Episode, type Series } from '@/api/tv'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi, useSession } from '@/session/session'

import { withTransfer } from './library-model'

// Title pages stay current from change events; they poll only while the event stream is down.
const detailPoll = 30_000

export function useMovies() {
  const api = useApi()
  return useQuery({ queryKey: ['movies', 'list'], queryFn: ({ signal }) => listMovies(api, signal) })
}

export function useMovie(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['movies', 'detail', id], queryFn: ({ signal }) => getMovie(api, id, signal), refetchInterval: usePollInterval(detailPoll) })
}

export function useMovieHistory(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['movies', 'history', id], queryFn: ({ signal }) => movieHistory(api, id, signal) })
}

export function useSeriesList() {
  const api = useApi()
  return useQuery({ queryKey: ['tv', 'list'], queryFn: ({ signal }) => listSeries(api, signal) })
}

// The series detail carries every episode, so season and episode pages read it too.
export function useSeries(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['tv', 'detail', id], queryFn: ({ signal }) => getSeries(api, id, signal), refetchInterval: usePollInterval(detailPoll) })
}

export function useSeriesHistory(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['tv', 'history', id], queryFn: ({ signal }) => seriesHistory(api, id, signal) })
}

export function useSubtitles(kind: VideoKind, id: string) {
  const api = useApi()
  const enabled = useSession().can('subtitles.read')
  return useQuery({ queryKey: ['subtitles', 'detail', kind, id], queryFn: ({ signal }) => subtitleDetail(api, kind, id, signal), enabled })
}

// Probing reads the file, so the key names the file and a new import probes again.
export function useStreams(kind: VideoKind, id: string, file: string | undefined) {
  const api = useApi()
  const enabled = useSession().can('subtitles.read') && Boolean(file)
  return useQuery({ queryKey: ['subtitles', 'streams', kind, id, file], queryFn: ({ signal }) => videoStreams(api, kind, id, signal), enabled, staleTime: Infinity })
}

// Applies transfer progress to cached movies instead of refetching them every second.
export function useMovieProgress() {
  const queries = useQueryClient()
  const listener = useCallback(
    (event: ServerEvent) => {
      if (event.topic !== 'progress') return
      queries.setQueryData<Movie[]>(['movies', 'list'], (list) => list && withTransfer(list, event.transfer))
      queries.setQueriesData<Movie>({ queryKey: ['movies', 'detail'] }, (movie) => movie && withTransfer([movie], event.transfer)[0])
    },
    [queries],
  )
  useServerEvents(listener)
}

// Marks episodes monitored in the cached series at once; the server's answer replaces it when the write settles.
export function patchEpisodes(queries: QueryClient, seriesId: string, match: (episode: Episode) => boolean, monitored: boolean) {
  queries.setQueryData<Series>(['tv', 'detail', seriesId], (series) => series && { ...series, episodes: series.episodes?.map((episode) => (match(episode) ? { ...episode, monitored } : episode)) })
}
