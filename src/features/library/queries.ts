import { useMutation, useMutationState, useQuery, useQueryClient, type MutationState, type QueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'

import type { ServerEvent } from '@/api/events'
import { getMovie, listMovies, movieHistory, type Movie } from '@/api/movies'
import { playbackSupported, type PlaybackSupport } from '@/api/playback'
import { downloadSubtitle, finished, subtitleDetail, subtitleJob, videoStreams, type SubtitleJob, type SubtitleResult, type VideoKind } from '@/api/subtitles'
import { getSeries, listSeries, seriesHistory, type Episode, type Series } from '@/api/tv'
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

// The latest subtitle download for one video. It lives in the client's mutation cache, not the screen, so leaving the title
// and opening it again keeps the job and the lock: busy from the request until the job has finished. Signing out clears it.
export function useSubtitleDownload(kind: VideoKind, id: string) {
  const api = useApi()
  const mutationKey = ['subtitles', 'download', kind, id]
  const { mutateAsync } = useMutation({ mutationKey, mutationFn: (result: SubtitleResult) => downloadSubtitle(api, kind, id, result), gcTime: Infinity })
  const latest = useMutationState({ filters: { mutationKey, exact: true }, select: (mutation) => mutation.state as MutationState<SubtitleJob, Error, SubtitleResult> }).at(-1)
  const job = useSubtitleJob(latest?.data?.id).data
  return { start: mutateAsync, job, busy: latest?.status === 'pending' || (latest?.data !== undefined && !(job && finished(job))) }
}

// A server without playback routes, or one that refuses this sign-in, gets a disabled Play instead of a broken player;
// undefined while asking. Supported holds for the connection; anything else is asked again when a screen opens or comes
// back into view and when the app returns, as the server or the account may have changed. A failed check leaves Play to
// the player, which explains the failure. The server refuses with 403 both an API token, which gets no Jellyfin session,
// and an account without library.read; a token this app minted is the phone's own sign-in, so for it, or once the rechecked
// account cannot read the library, the refusal is the permission ('denied').
export function usePlaybackSupported(): PlaybackSupport | 'denied' | undefined {
  const api = useApi()
  const queries = useQueryClient()
  const { connection, can, recheck } = useSession()
  const query = useQuery({
    queryKey: supportKey,
    queryFn: async ({ signal }) => {
      const support = await playbackSupported(api, signal)
      if (support === 'forbidden') recheck()
      return support
    },
    staleTime: ({ state }) => (state.data === 'supported' ? Infinity : 0),
    gcTime: Infinity,
  })
  // Only a known refusal is asked again; joining a check already under way, such as the one mounting starts.
  useFocusEffect(
    useCallback(() => void queries.refetchQueries({ queryKey: supportKey, predicate: ({ state }) => !!state.data && state.data !== 'supported' }, { cancelRefetch: false }), [queries]),
  )
  const support = query.data ?? (query.isError ? 'supported' : undefined)
  return support === 'forbidden' && (connection?.minted || !can('library.read')) ? 'denied' : support
}

const supportKey = ['playback', 'supported'] as const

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

// Marks episodes monitored in the cached series at once; the server's answer replaces it when the write settles.
export function patchEpisodes(queries: QueryClient, seriesId: string, match: (episode: Episode) => boolean, monitored: boolean) {
  queries.setQueryData<Series>(['tv', 'detail', seriesId], (series) => series && { ...series, episodes: series.episodes?.map((episode) => (match(episode) ? { ...episode, monitored } : episode)) })
}
