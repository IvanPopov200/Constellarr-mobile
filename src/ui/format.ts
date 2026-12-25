// Values arrive as bytes, bytes per second, seconds, and ISO strings; these turn them into words only where shown.
// Anything unknown (missing, NaN, negative, Go's zero time) becomes an em dash rather than a guess.
export const unknown = '—'

const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']

const known = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

export function formatBytes(bytes: number | null | undefined) {
  if (!known(bytes)) return unknown
  const unit = bytes < 1 ? 0 : Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** unit
  return `${value >= 10 || unit === 0 ? Math.round(value).toLocaleString() : value.toFixed(1)} ${units[unit]}`
}

export function formatSpeed(bytesPerSecond: number | null | undefined) {
  return known(bytesPerSecond) ? `${formatBytes(bytesPerSecond)}/s` : unknown
}

// 0 → "0s", 95 → "1m 35s", 7_260 → "2h 1m", 200_000 → "2d 7h"; two units at most.
export function formatDuration(seconds: number | null | undefined) {
  if (!known(seconds)) return unknown
  const total = Math.round(seconds)
  const parts: [number, string][] = [
    [Math.floor(total / 86_400), 'd'],
    [Math.floor((total % 86_400) / 3_600), 'h'],
    [Math.floor((total % 3_600) / 60), 'm'],
    [total % 60, 's'],
  ]
  const first = parts.findIndex(([value]) => value > 0)
  if (first === -1) return '0s'
  return parts
    .slice(first, first + 2)
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value}${unit}`)
    .join(' ')
}

// A date-only value such as an air date ("2026-12-08") is a calendar day where the user is, not UTC midnight;
// a year or month alone, as MusicBrainz release dates can be, is its first day.
export function parseInstant(iso: string | null | undefined) {
  const parts = iso ? /^(\d{4})(?:-(\d{2})(?:-(\d{2})(T.+)?)?)?$/.exec(iso) : null
  if (!iso || !parts) return null
  const [year, month = 1, day = 1] = parts.slice(1, 4).filter(Boolean).map(Number)
  // Go's zero time (year 1) and days that do not exist, such as 31 February, are unknown rather than rolled over.
  const calendar = new Date(Date.UTC(year, month - 1, day))
  if (year < 1000 || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null
  const date = parts[4] ? new Date(iso) : new Date(year, month - 1, day)
  return Number.isFinite(date.getTime()) ? date : null
}

// "8 Dec", or "8 Dec 2025" outside the current year, in the device's locale order.
export function formatDate(iso: string | null | undefined, now = new Date()) {
  const date = parseInstant(iso)
  if (!date) return unknown
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

// Seconds in, clock text out: 4:05, or 1:02:03 past the hour.
export function formatClock(seconds: number) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const pad = (value: number) => String(value).padStart(2, '0')
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`
}

export function formatTime(iso: string | null | undefined) {
  const date = parseInstant(iso)
  return date ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : unknown
}

// "just now", "5m ago", "in 3h", "2d ago"; past a month it falls back to the date.
export function formatRelative(iso: string | null | undefined, now = new Date()) {
  const date = parseInstant(iso)
  if (!date) return unknown
  const seconds = (date.getTime() - now.getTime()) / 1000
  const minutes = Math.round(Math.abs(seconds) / 60)
  if (minutes < 1) return 'just now'
  const hours = Math.round(minutes / 60)
  const days = Math.round(hours / 24)
  const amount = minutes < 60 ? `${minutes}m` : hours < 24 ? `${hours}h` : days <= 30 ? `${days}d` : null
  if (!amount) return formatDate(iso, now)
  return seconds < 0 ? `${amount} ago` : `in ${amount}`
}
