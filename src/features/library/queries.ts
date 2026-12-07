import { useQuery, type QueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'

import type { ServerEvent } from '@/api/events'
import { getMovie, listMovies, movieHistory, type Movie } from '@/api/movies'
import { playbackSupported } from '@/api/playback'
import { finished, subtitleDetail, subtitleJob, videoStreams, type VideoKind } from '@/api/subtitles'
import { getSeries, listSeries, seriesHistory, type Episode, type Series } from '@/api/tv'
import { usePollInterval, useServerEvents } from '@/session/live'
import { useApi, useSession } from '@/session/session'

import { withTransfer } from './library-model'

// Library screens stay current from change events; they poll only while the event stream is down.
export const libraryPoll = 30_000

export function useMovies() {
  const api = useApi()
  return useQuery({ queryKey: ['movies', 'list'], queryFn: ({ signal }) => listMovies(api, signal), refetchInterval: usePollInterval(libraryPoll) })
}

export function useMovie(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['movies', 'detail', id], queryFn: ({ signal }) => getMovie(api, id, signal), refetchInterval: usePollInterval(libraryPoll) })
}

export function useMovieHistory(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['movies', 'history', id], queryFn: ({ signal }) => movieHistory(api, id, signal) })
}

export function useSeriesList() {
  const api = useApi()
  return useQuery({ queryKey: ['tv', 'list'], queryFn: ({ signal }) => listSeries(api, signal), refetchInterval: usePollInterval(libraryPoll) })
}

// The series detail carries every episode, so season and episode pages read it too.
export function useSeries(id: string) {
  const api = useApi()
  return useQuery({ queryKey: ['tv', 'detail', id], queryFn: ({ signal }) => getSeries(api, id, signal), refetchInterval: usePollInterval(libraryPoll) })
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

// Probing reads the file the server picks, so the key names that file and a new import probes again.
export function useStreams(kind: VideoKind, id: string, file: string | undefined) {
  const api = useApi()
  const enabled = useSession().can('subtitles.read') && Boolean(file)
  return useQuery({ queryKey: ['subtitles', 'streams', kind, id, file], queryFn: ({ signal }) => videoStreams(api, kind, id, signal), enabled, staleTime: Infinity })
}

// A queued subtitle download until it is done, failed, or cancelled; job changes arrive as subtitles events.
export function useSubtitleJob(id: string | undefined) {
  const api = useApi()
  const poll = usePollInterval(3_000)
  return useQuery({
    queryKey: ['subtitles', 'job', id],
    queryFn: ({ signal }) => subtitleJob(api, id ?? '', signal),
    enabled: Boolean(id),
    refetchInterval: ({ state }) => (state.data && finished(state.data) ? false : poll),
  })
}

// A server without playback routes gets a disabled Play instead of a broken player; undefined while asking. Yes holds
// for the connection; no is asked again by the next screen and when the app returns, as the server may have been updated.
// A failed check leaves Play to the player, which explains the failure.
export function usePlaybackSupported() {
  const api = useApi()
  const query = useQuery({ queryKey: ['playback', 'supported'], queryFn: ({ signal }) => playbackSupported(api, signal), staleTime: ({ state }) => (state.data ? Infinity : 0), gcTime: Infinity })
  return query.data ?? (query.isError || undefined)
}

// Live transfer percentages by job id, kept outside the catalog queries: writing them into cached movies would
// clear their errors and stale flags and rebuild the whole grid every second.
export function useLiveProgress(movies: Movie[] | undefined) {
  const [percents, setPercents] = useState<Record<string, number>>({})
  const listener = useCallback(
    (event: ServerEvent) => {
      if (event.topic === 'progress') setPercents((current) => withTransfer(current, movies ?? [], event.transfer))
    },
    [movies],
  )
  useServerEvents(listener)
  return percents
}

// Marks episodes monitored in the cached series at once; the server's answer replaces it when the write settles.
export function patchEpisodes(queries: QueryClient, seriesId: string, match: (episode: Episode) => boolean, monitored: boolean) {
  queries.setQueryData<Series>(['tv', 'detail', seriesId], (series) => series && { ...series, episodes: series.episodes?.map((episode) => (match(episode) ? { ...episode, monitored } : episode)) })
}
