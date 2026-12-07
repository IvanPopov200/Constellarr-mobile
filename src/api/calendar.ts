import type { ApiClient } from '@/api/client'

export type MediaType = 'movie' | 'tv' | 'music'

// Mirrors discovery.CalendarEntry. date is a release or air day ("2026-12-08") with no time or zone.
export type CalendarEntry = {
  id: string
  mediaType: MediaType
  source: string
  title: string
  // Movies: a status sentence; TV: "S01E02 Episode title"; music: the release type, such as "Album".
  subtitle: string
  date: string
  year: number
  poster: string
  // The movie, the series, or the album.
  libraryId: string
  status: string
  imdbId?: string
  season?: number
  episode?: number
  artist?: string
  // Asked for in Constellarr-backlog#30; absent until the server sends them.
  episodeId?: string
  airsAt?: string
  release?: 'cinema' | 'digital' | 'physical'
  // Why a failed or import-failed entry failed, safe to show.
  error?: string
}

export type CalendarSource = { id: string; mediaType: MediaType; available: boolean }

export type CalendarView = { entries: CalendarEntry[]; sources: CalendarSource[]; from: string; to: string }

// The server sends at most this many entries for one request and says nothing when it drops the rest (backlog #30).
export const calendarCap = 1000

// Every release from one day to another, both inclusive and both local days.
export const getCalendar = (client: ApiClient, from: string, to: string, signal?: AbortSignal) => client.get<CalendarView>('/calendar', { query: { from, to }, signal })
