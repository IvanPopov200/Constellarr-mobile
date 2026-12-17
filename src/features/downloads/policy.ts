import type { DownloadLimit, DownloadWindow, OutsideSchedule, TransferPolicy, TransferPolicyConfig } from '@/api/downloads'

export const maxWindows = 32
export const maxKbps = 1 << 30
export const maxMbps = 1_000_000
const weekMinutes = 7 * 24 * 60

export const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

export const dayGroups = [
  { label: 'Weekdays', days: [1, 2, 3, 4, 5] },
  { label: 'Weekends', days: [0, 6] },
  { label: 'Every day', days: [0, 1, 2, 3, 4, 5, 6] },
] as const

export const speedPresetsMib = [1, 2, 5, 10, 20] as const

export const timezoneSuggestions = [
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Warsaw',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Asia/Tokyo',
  'Australia/Sydney',
] as const

const everyDay = [0, 1, 2, 3, 4, 5, 6]
export const unlimited: DownloadLimit = { mode: 'unlimited', value: 0 }
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/

// Transfer limits travel as KiB/s; the interface shows MB/s (binary, like every size) and connection speeds in Mbps.
export function mibPerSecondToKib(mibPerSecond: number) {
  return Math.round(mibPerSecond * 1024)
}

export function kibPerSecondToMib(kibPerSecond: number) {
  return kibPerSecond / 1024
}

export function mbpsToKibPerSecond(mbps: number) {
  return Math.round((mbps * 1_000_000) / 8 / 1024)
}

export function formatSpeedLimit(kibPerSecond: number) {
  if (!Number.isFinite(kibPerSecond) || kibPerSecond <= 0) return 'Unlimited'
  const mib = kibPerSecondToMib(kibPerSecond)
  if (mib < 1) return `${Math.round(kibPerSecond)} KB/s`
  return `${mib >= 10 ? Math.round(mib) : Number(mib.toFixed(1))} MB/s`
}

// Accepts either dot or comma decimals from locale keypads; empty or malformed text becomes null rather than zero.
export function parseDecimal(text: string): number | null {
  const normalized = text.trim().replace(',', '.')
  if (!normalized || !/^\d*(?:\.\d+)?$/.test(normalized) || normalized === '.') return null
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

export function formatInputNumber(value: number | null) {
  return value === null || !Number.isFinite(value) ? '' : String(value)
}

export function likelyTimeZone(value: string) {
  return /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(value.trim())
}

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {
    return ''
  }
}

export function parseClock(value: string): number | null {
  if (!timePattern.test(value)) return null
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

export function wallClock(value: string) {
  const parsed = parseClock(value)
  if (parsed === null) return value
  return timeFormat.format(new Date(2000, 0, 1, Math.floor(parsed / 60), parsed % 60))
}

export function timingHint(window: Pick<DownloadWindow, 'start' | 'end'>) {
  const start = parseClock(window.start)
  const end = parseClock(window.end)
  if (start === null || end === null) return null
  if (start === end) return 'Runs all day on the selected days.'
  if (end < start) return `Runs overnight, until ${wallClock(window.end)} the next day.`
  return null
}

// "7:00 AM" today or tomorrow morning, "Mon 7:00 AM" further out.
export function formatNextChange(value: string, now = Date.now()) {
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return value
  const time = timeFormat.format(at)
  return at.getTime() - now < 20 * 3600_000 ? time : `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
}

export type PolicyNotice = { tone: 'warning' | 'info'; title: string; detail: string }

// Matches the web app's describeState: shown only while downloads are paused, held, or speed-capped.
export function describePolicy({ config, effective }: TransferPolicy, now = Date.now()): PolicyNotice | null {
  const next = effective.nextChange ? formatNextChange(effective.nextChange, now) : ''
  const windowName = /^window "(.+?)"/.exec(effective.reason)?.[1]
  if (config.paused) return { tone: 'warning', title: 'Transfers are paused', detail: 'Downloads wait until you resume.' }
  if (effective.held) {
    return { tone: 'warning', title: 'Waiting for disk space', detail: [effective.reason, 'resumes when space frees up'].filter(Boolean).join(' · ') }
  }
  if (effective.paused) {
    return {
      tone: 'warning',
      title: 'Paused by schedule',
      detail: [windowName ?? 'Outside download hours', next && `resumes ${next}`].filter(Boolean).join(' · '),
    }
  }
  if (effective.limitBytesPerSecond > 0) {
    return {
      tone: 'info',
      title: `Limited to ${formatSpeedLimit(effective.limitBytesPerSecond / 1024)}`,
      detail: [windowName, next && `changes ${next}`].filter(Boolean).join(' · '),
    }
  }
  return null
}

export function policySummary(config: TransferPolicyConfig) {
  const cap =
    config.limit.mode === 'kbps' && config.limit.value > 0
      ? formatSpeedLimit(config.limit.value)
      : config.limit.mode === 'percent' && config.limit.value > 0
        ? `${Math.round(config.limit.value)}% of line`
        : 'No limit'
  return config.scheduleEnabled ? `${cap} · Schedule on` : cap
}

export const schedulePresets: { label: string; outside: OutsideSchedule; window: Omit<DownloadWindow, 'id'> }[] = [
  { label: 'Full speed overnight, paused by day', outside: 'paused', window: { name: 'Overnight', days: everyDay, start: '22:00', end: '07:00', action: 'full', limit: unlimited } },
  { label: 'Pause overnight', outside: 'normal', window: { name: 'Quiet hours', days: everyDay, start: '23:00', end: '07:00', action: 'paused', limit: unlimited } },
  { label: 'Limit during work hours', outside: 'normal', window: { name: 'Work hours', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', action: 'limited', limit: { mode: 'kbps', value: mibPerSecondToKib(2) } } },
]

let windowCounter = 0
export const newWindowId = () => `window-${Date.now().toString(36)}-${++windowCounter}`

// A new window fills the time after the last one, so adding it never starts as an exact overlap.
export function nextWindow(last?: DownloadWindow): DownloadWindow {
  const timing = last ? { days: [...last.days], start: last.end, end: last.start } : { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' }
  return { id: newWindowId(), name: '', ...timing, action: 'paused', limit: unlimited }
}

export function clonePolicyConfig(config: TransferPolicyConfig): TransferPolicyConfig {
  return {
    ...config,
    limit: { ...config.limit },
    windows: config.windows.map((window) => ({
      ...window,
      days: [...window.days],
      limit: { ...window.limit },
    })),
  }
}

export function usesPercentage(config: TransferPolicyConfig) {
  return (
    config.limit.mode === 'percent' ||
    (config.scheduleEnabled && config.windows.some((window) => window.action === 'limited' && window.limit.mode === 'percent'))
  )
}

export type LimitText = { speedMib: string; percent: string }
export type PolicyFields = { mbps: string; limit: LimitText; windows: Record<string, LimitText> }

export function limitText(limit: DownloadLimit): LimitText {
  return {
    speedMib: limit.mode === 'kbps' && limit.value > 0 ? String(Number(kibPerSecondToMib(limit.value).toFixed(2))) : '2',
    percent: limit.mode === 'percent' && limit.value > 0 ? String(Math.round(limit.value)) : '50',
  }
}

export function policyFields(config: TransferPolicyConfig): PolicyFields {
  return {
    mbps: config.connectionMbps > 0 ? String(config.connectionMbps) : '',
    limit: limitText(config.limit),
    windows: Object.fromEntries(config.windows.map((window) => [window.id, limitText(window.limit)])),
  }
}

function limitFromText(fields: LimitText, mode: DownloadLimit['mode']): DownloadLimit {
  if (mode === 'kbps') {
    const mib = parseDecimal(fields.speedMib)
    return { mode, value: mib !== null && mib > 0 ? mibPerSecondToKib(mib) : 0 }
  }
  if (mode === 'percent') {
    const share = parseDecimal(fields.percent)
    return { mode, value: share !== null ? Math.round(share) : 0 }
  }
  return unlimited
}

export function buildPolicyConfig(draft: TransferPolicyConfig, fields: PolicyFields): TransferPolicyConfig {
  const mbps = parseDecimal(fields.mbps)
  return {
    ...draft,
    timezone: draft.timezone.trim(),
    connectionMbps: mbps ?? 0,
    limit: limitFromText(fields.limit, draft.limit.mode),
    windows: draft.windows.map((window) => ({
      ...window,
      name: window.name.trim(),
      days: [...window.days].sort((a, b) => a - b),
      limit: limitFromText(
        fields.windows[window.id] ?? limitText(window.limit),
        window.action === 'limited' ? (window.limit.mode === 'percent' ? 'percent' : 'kbps') : 'unlimited',
      ),
    })),
  }
}

export type WindowIssues = { days?: string; start?: string; end?: string; speed?: string }
export type PolicyIssues = { speed?: string; share?: string; connection?: string; timezone?: string; overlap?: string; windows: Record<string, WindowIssues> }

const shareRange = (value: number) => value >= 1 && value <= 100

function windowLabel(windows: DownloadWindow[], index: number) {
  return windows[index].name.trim() || `Window ${index + 1}`
}

// Mirrors backend transferpolicy.checkOverlaps across all 10,080 minutes of a week, wrapping past Saturday midnight.
export function findWindowOverlap(windows: DownloadWindow[]): string | null {
  const occupied = new Int16Array(weekMinutes)
  for (let i = 0; i < windows.length; i++) {
    const window = windows[i]
    const start = parseClock(window.start)
    const end = parseClock(window.end)
    if (start === null || end === null) continue
    let span = end - start
    if (span <= 0) span += 24 * 60
    for (const day of window.days) {
      if (day < 0 || day > 6) continue
      const base = day * 24 * 60 + start
      for (let offset = 0; offset < span; offset++) {
        const minute = ((base + offset) % weekMinutes + weekMinutes) % weekMinutes
        const other = occupied[minute]
        if (other !== 0 && other !== i + 1) {
          return `Windows "${windowLabel(windows, other - 1)}" and "${windowLabel(windows, i)}" overlap.`
        }
        occupied[minute] = i + 1
      }
    }
  }
  return null
}

export function validatePolicy(config: TransferPolicyConfig): PolicyIssues {
  const issues: PolicyIssues = { windows: {} }
  if (usesPercentage(config) && (!(config.connectionMbps > 0) || config.connectionMbps > maxMbps)) {
    issues.connection = 'Enter your connection speed.'
  }
  if (config.limit.mode === 'percent' && !shareRange(config.limit.value)) issues.share = 'Enter 1 to 100.'
  if (config.limit.mode === 'kbps' && (!(config.limit.value > 0) || config.limit.value > maxKbps)) issues.speed = 'Enter a speed above zero.'
  if (!config.scheduleEnabled) return issues
  if (!likelyTimeZone(config.timezone)) issues.timezone = 'Enter a timezone such as Europe/Berlin.'
  if (config.windows.length > maxWindows) issues.overlap = `At most ${maxWindows} schedule windows are supported.`
  for (const window of config.windows) {
    const found: WindowIssues = {}
    if (window.days.length === 0) found.days = 'Pick at least one day.'
    if (parseClock(window.start) === null) found.start = 'Use HH:MM (00:00–23:59).'
    if (parseClock(window.end) === null) found.end = 'Use HH:MM (00:00–23:59).'
    if (
      window.action === 'limited' &&
      (window.limit.mode === 'percent' ? !shareRange(window.limit.value) : !(window.limit.value > 0) || window.limit.value > maxKbps)
    ) {
      found.speed = window.limit.mode === 'percent' ? 'Enter 1 to 100.' : 'Enter a speed above zero.'
    }
    if (Object.keys(found).length > 0) issues.windows[window.id] = found
  }
  if (!issues.overlap) {
    const overlap = findWindowOverlap(config.windows)
    if (overlap) issues.overlap = overlap
  }
  return issues
}

export function hasPolicyIssues(issues: PolicyIssues) {
  return Boolean(issues.speed || issues.share || issues.connection || issues.timezone || issues.overlap || Object.keys(issues.windows).length > 0)
}
