import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'

import type { ServerEvent } from '@/api/events'
import { getMovie, listMovies, movieHistory, type Movie } from '@/api/movies'
import { erasesFiles, serverVersion } from '@/api/operations'
import { subtitleDetail, subtitleJobs, videoStreams, type VideoKind } from '@/api/subtitles'
import { getSeries, listSeries, seriesHistory } from '@/api/tv'
import { useLive, usePollInterval, useServerEvents } from '@/session/live'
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
  return useQuery({ queryKey: ['subtitles', 'detail', kind, id], queryFn: ({ signal }) => subtitleDetail(api, kind, id, signal), enabled, refetchInterval: usePollInterval(libraryPoll) })
}

// Probing reads the file the server picks, so the key names that file and a new import probes again.
export function useStreams(kind: VideoKind, id: string, file: string | undefined) {
  const api = useApi()
  const enabled = useSession().can('subtitles.read') && Boolean(file)
  return useQuery({ queryKey: ['subtitles', 'streams', kind, id, file], queryFn: ({ signal }) => videoStreams(api, kind, id, signal), enabled, staleTime: Infinity })
}

export function useSubtitleJobs(kind: VideoKind, id: string) {
  const api = useApi()
  return useQuery({
    queryKey: ['subtitles', 'jobs'],
    queryFn: ({ signal }) => subtitleJobs(api, signal),
    select: (jobs) => jobs.filter((job) => job.videoKind === kind && job.videoId === id),
    enabled: useSession().can('subtitles.read'),
    refetchInterval: usePollInterval(10_000),
  })
}

// Whether the server erases files for good (erasesFiles). Only monitoring.read may ask for its version, so without it the answer
// is no and only what every server does is offered. Asked again with each sheet, as the server may have been updated.
export function useErasesFiles() {
  const api = useApi()
  const allowed = useSession().can('monitoring.read')
  const { data } = useQuery({ queryKey: ['auth', 'version'], queryFn: ({ signal }) => serverVersion(api, signal), enabled: allowed, staleTime: 0 })
  return allowed && data !== undefined && erasesFiles(data)
}

const noPercents: Record<string, number> = {}

// Live transfer percentages by job id, kept outside the catalog queries: writing them into cached movies would
// clear their errors and stale flags and rebuild the whole grid every second. They hold only while the event stream is
// open and until the catalog answers again (updatedAt), so a stale percentage never outranks fresher polling.
export function useLiveProgress(movies: Movie[] | undefined, updatedAt: number) {
  const live = useLive()
  const [overlay, setOverlay] = useState({ since: updatedAt, percents: noPercents })
  const listener = useCallback(
    (event: ServerEvent) => {
      if (event.topic !== 'progress') return
      setOverlay((current) => {
        const base = current.since === updatedAt ? current.percents : noPercents
        const percents = withTransfer(base, movies ?? [], event.transfer)
        return percents === base ? current : { since: updatedAt, percents }
      })
    },
    [movies, updatedAt],
  )
  useServerEvents(listener)
  // A dropped stream expires them for good, so they cannot come back if the reconnection's refetch fails.
  if (!live && overlay.percents !== noPercents) setOverlay({ since: updatedAt, percents: noPercents })
  return live && overlay.since === updatedAt ? overlay.percents : noPercents
}
