import type { Href } from 'expo-router'

import { calendarCap, type CalendarEntry, type CalendarView, type MediaType } from '@/api/calendar'
import { formatTime, parseInstant } from '@/ui/format'
import { routes } from '@/ui/routes'
import { statuses, type Status } from '@/ui/status'

export type Kind = MediaType | 'all'
export type Day = { day: string; entries: CalendarEntry[] }

// The agenda loads this many days at a time, forward or back.
export const windowDays = 28

// A local calendar day as "2026-12-08".
export function isoDay(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// Noon keeps the arithmetic on the right day when a clock change skips or repeats midnight.
export function addDays(day: string, days: number) {
  const [year, month, date] = day.split('-').map(Number)
  return isoDay(new Date(year, month - 1, date + days, 12))
}

// The local day an entry belongs to: the day of its air instant where the server knows one, else its date as sent.
export function entryDay(entry: CalendarEntry) {
  const at = entry.airsAt ? parseInstant(entry.airsAt) : null
  return at ? isoDay(at) : entry.date.slice(0, 10)
}

// Days with releases of the chosen kind, in order; today always has a heading inside the loaded range once anything is shown.
export function groupByDay(entries: CalendarEntry[], kind: Kind, today: string, range: { from: string; to: string }): Day[] {
  const dated = entries
    .filter((entry) => kind === 'all' || entry.mediaType === kind)
    .map((entry) => ({ entry, day: entryDay(entry), at: parseInstant(entry.airsAt)?.getTime() ?? 0 }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at)
  const days: Day[] = []
  for (const { entry, day } of dated) {
    const last = days.at(-1)
    if (last?.day === day) last.entries.push(entry)
    else days.push({ day, entries: [entry] })
  }
  if (days.length > 0 && today >= range.from && today <= range.to && !days.some((group) => group.day === today)) {
    const index = days.findIndex((group) => group.day > today)
    days.splice(index === -1 ? days.length : index, 0, { day: today, entries: [] })
  }
  return days
}

// "Today · Monday 7 December"; the year only outside the current one.
export function dayLabel(day: string, today: string) {
  const date = parseInstant(day)!
  const relative = day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : day === addDays(today, -1) ? 'Yesterday' : ''
  const full = date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' })
  return relative ? `${relative} · ${full}` : full
}

const releases = { cinema: 'In cinemas', digital: 'Digital release', physical: 'Physical release' }

// The line under the title: time where known, then the episode, the artist and release type, or the kind of movie release.
export function entryDetail(entry: CalendarEntry) {
  const time = entry.airsAt ? formatTime(entry.airsAt) : ''
  const code = entry.episode ? `S${String(entry.season ?? 0).padStart(2, '0')}E${String(entry.episode).padStart(2, '0')}` : ''
  const parts =
    entry.mediaType === 'tv'
      ? [code, entry.subtitle.replace(/^S\d+E\d+\s*/, '')]
      : entry.mediaType === 'music'
        ? [entry.artist, entry.subtitle]
        : [entry.release ? releases[entry.release] : 'Movie']
  return [time, ...parts].filter(Boolean).join(' · ')
}

// The library's state of a release; an unreleased wanted title is coming soon, a released one is missing.
export function entryStatus(entry: CalendarEntry, today: string): Status | null {
  switch (entry.status) {
    case 'available':
      return statuses.downloaded
    case 'cutoff-unmet':
      return statuses.upgradeWanted
    case 'downloading':
      return statuses.downloading()
    case 'importing':
      return statuses.importing
    case 'failed':
      return statuses.failed(entry.error)
    case 'import-failed':
      return statuses.failed(entry.error || 'could not import')
    case 'unmonitored':
      return statuses.unmonitored
    case 'wanted':
    case 'missing':
      return entryDay(entry) > today ? statuses.comingSoon() : statuses.missing
    default:
      return null
  }
}

// The library page behind an entry; an episode opens itself once the server names it.
export function entryHref(entry: CalendarEntry): Href | undefined {
  if (!entry.libraryId) return undefined
  if (entry.mediaType === 'movie') return routes.movie(entry.libraryId)
  if (entry.mediaType === 'music') return routes.album(entry.libraryId)
  return entry.episodeId ? routes.episode(entry.libraryId, entry.episodeId) : routes.series(entry.libraryId)
}

export function coverageNote(windows: Pick<CalendarView, 'entries' | 'truncated'>[]) {
  return windows.some((page) => page.truncated ?? page.entries.length >= calendarCap) ? 'Some releases in this range are not shown.' : ''
}

const weekDays = 7

// The week from today: which kinds each day brings, and the next releases.
export function weekAhead(entries: CalendarEntry[], today: string, limit = 5) {
  const range = { from: today, to: addDays(today, weekDays - 1) }
  const days = groupByDay(entries, 'all', today, range).filter(({ day }) => day >= range.from && day <= range.to)
  return {
    days: Array.from({ length: weekDays }, (_, index) => {
      const day = addDays(today, index)
      return { day, kinds: [...new Set(days.find((group) => group.day === day)?.entries.map((entry) => entry.mediaType))] }
    }),
    next: days.flatMap(({ day, entries }) => entries.map((entry) => ({ day, entry }))).slice(0, limit),
  }
}

// "Today", "Tomorrow", then the weekday.
export const shortDay = (day: string, today: string) => (day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : parseInstant(day)!.toLocaleDateString(undefined, { weekday: 'short' }))
