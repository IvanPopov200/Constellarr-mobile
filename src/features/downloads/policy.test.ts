import type { TransferPolicy, TransferPolicyConfig } from '@/api/downloads'
import {
  buildPolicyConfig,
  describePolicy,
  findWindowOverlap,
  formatSpeedLimit,
  hasPolicyIssues,
  mbpsToKibPerSecond,
  mibPerSecondToKib,
  nextWindow,
  parseDecimal,
  policyFields,
  policySummary,
  timingHint,
  unlimited,
  validatePolicy,
} from '@/features/downloads/policy'

const baseConfig = (overrides: Partial<TransferPolicyConfig> = {}): TransferPolicyConfig => ({
  paused: false,
  timezone: 'Europe/Berlin',
  connectionMbps: 0,
  limit: unlimited,
  scheduleEnabled: false,
  outsideSchedule: 'normal',
  windows: [],
  ...overrides,
})

const policy = (
  config: Partial<TransferPolicyConfig> = {},
  effective: Partial<TransferPolicy['effective']> = {},
): TransferPolicy => ({
  config: baseConfig(config),
  effective: {
    paused: false,
    reason: 'schedule off allows unlimited',
    limitBytesPerSecond: 0,
    ...effective,
  },
})

describe('policy units and formatting', () => {
  it('converts MB/s and Mbps to KiB/s and formats speed limits', () => {
    expect(mibPerSecondToKib(2.5)).toBe(2560)
    expect(mbpsToKibPerSecond(100)).toBe(12207)
    expect(formatSpeedLimit(0)).toBe('Unlimited')
    expect(formatSpeedLimit(512)).toBe('512 KB/s')
    expect(formatSpeedLimit(2560)).toBe('2.5 MB/s')
    expect(formatSpeedLimit(15 * 1024)).toBe('15 MB/s')
  })

  it('parses dot and comma decimals without turning blank input into zero', () => {
    expect(parseDecimal('2.5')).toBe(2.5)
    expect(parseDecimal('2,5')).toBe(2.5)
    expect(parseDecimal('')).toBeNull()
    expect(parseDecimal('.')).toBeNull()
    expect(parseDecimal('-1')).toBeNull()
    expect(parseDecimal('abc')).toBeNull()
  })
})

describe('describePolicy', () => {
  it('returns null when running unlimited', () => {
    expect(describePolicy(policy())).toBeNull()
  })

  it('describes manual pause, disk hold, scheduled pause, and speed limits', () => {
    expect(describePolicy(policy({ paused: true }, { paused: true, reason: 'paused manually' }))).toEqual({
      tone: 'warning',
      title: 'Transfers are paused',
      detail: 'Downloads wait until you resume.',
    })

    expect(describePolicy(policy({}, { paused: true, held: true, reason: '3.1 GB free, needs 8.4 GB' }))).toEqual({
      tone: 'warning',
      title: 'Waiting for disk space',
      detail: '3.1 GB free, needs 8.4 GB · resumes when space frees up',
    })

    const scheduled = describePolicy(
      policy({}, { paused: true, reason: 'window "Quiet hours" is paused', nextChange: '2026-12-18T07:00:00Z' }),
      Date.parse('2026-12-18T01:00:00Z'),
    )
    expect(scheduled?.tone).toBe('warning')
    expect(scheduled?.title).toBe('Paused by schedule')
    expect(scheduled?.detail).toContain('Quiet hours')
    expect(scheduled?.detail).toContain('resumes')

    const limited = describePolicy(
      policy({}, { paused: false, reason: 'window "Work hours" limits to 2048 KiB/s', limitBytesPerSecond: 2 * 1024 * 1024 }),
    )
    expect(limited).toEqual({
      tone: 'info',
      title: 'Limited to 2 MB/s',
      detail: 'Work hours',
    })
  })

  it('summarizes cap and schedule state concisely', () => {
    expect(policySummary(baseConfig())).toBe('No limit')
    expect(policySummary(baseConfig({ limit: { mode: 'kbps', value: 5120 } }))).toBe('5 MB/s')
    expect(policySummary(baseConfig({ limit: { mode: 'percent', value: 40 }, scheduleEnabled: true }))).toBe('40% of line · Schedule on')
  })
})

describe('validatePolicy and overlap detection', () => {
  it('requires connection speed whenever global or scheduled limits use percent', () => {
    const globalPercent = validatePolicy(baseConfig({ limit: { mode: 'percent', value: 50 }, connectionMbps: 0 }))
    expect(globalPercent.connection).toBeDefined()
    expect(hasPolicyIssues(globalPercent)).toBe(true)

    const scheduledPercent = validatePolicy(
      baseConfig({
        scheduleEnabled: true,
        windows: [{ id: 'w1', name: 'Work', days: [1], start: '09:00', end: '17:00', action: 'limited', limit: { mode: 'percent', value: 25 } }],
      }),
    )
    expect(scheduledPercent.connection).toBeDefined()

    const valid = validatePolicy(
      baseConfig({
        connectionMbps: 500,
        scheduleEnabled: true,
        windows: [{ id: 'w1', name: 'Work', days: [1], start: '09:00', end: '17:00', action: 'limited', limit: { mode: 'percent', value: 25 } }],
      }),
    )
    expect(hasPolicyIssues(valid)).toBe(false)
  })

  it('detects direct and overnight-wrap window overlaps', () => {
    expect(
      findWindowOverlap([
        { id: 'a', name: 'Night', days: [6], start: '22:00', end: '07:00', action: 'full', limit: unlimited },
        { id: 'b', name: 'Sunday morning', days: [0], start: '06:00', end: '10:00', action: 'paused', limit: unlimited },
      ]),
    ).toBe('Windows "Night" and "Sunday morning" overlap.')

    expect(
      findWindowOverlap([
        { id: 'a', name: 'Night', days: [6], start: '22:00', end: '07:00', action: 'full', limit: unlimited },
        { id: 'b', name: 'Sunday day', days: [0], start: '07:00', end: '22:00', action: 'paused', limit: unlimited },
      ]),
    ).toBeNull()
  })

  it('validates window fields, timezone, and builds clean payloads from text inputs', () => {
    const invalid = validatePolicy(
      baseConfig({
        scheduleEnabled: true,
        timezone: 'not a zone',
        windows: [{ id: 'w1', name: '', days: [], start: '25:00', end: 'bad', action: 'limited', limit: { mode: 'kbps', value: 0 } }],
      }),
    )
    expect(invalid.timezone).toBeDefined()
    expect(invalid.windows.w1).toEqual({
      days: 'Pick at least one day.',
      start: 'Use HH:MM (00:00–23:59).',
      end: 'Use HH:MM (00:00–23:59).',
      speed: 'Enter a speed above zero.',
    })

    const draft = baseConfig({
      limit: { mode: 'kbps', value: 2048 },
      scheduleEnabled: true,
      windows: [{ id: 'w1', name: '  Work  ', days: [5, 1], start: '09:00', end: '17:00', action: 'limited', limit: { mode: 'kbps', value: 1024 } }],
    })
    const fields = policyFields(draft)
    fields.limit.speedMib = '3,5'
    fields.windows.w1.speedMib = '1.5'
    const built = buildPolicyConfig(draft, fields)
    expect(built.limit).toEqual({ mode: 'kbps', value: mibPerSecondToKib(3.5) })
    expect(built.windows[0].name).toBe('Work')
    expect(built.windows[0].days).toEqual([1, 5])
    expect(built.windows[0].limit).toEqual({ mode: 'kbps', value: mibPerSecondToKib(1.5) })
  })

  it('hints overnight and all-day windows and chains nextWindow without overlap', () => {
    expect(timingHint({ start: '09:00', end: '09:00' })).toBe('Runs all day on the selected days.')
    expect(timingHint({ start: '22:00', end: '07:00' })).toContain('Runs overnight')
    expect(timingHint({ start: '09:00', end: '17:00' })).toBeNull()

    const first = nextWindow()
    const second = nextWindow(first)
    expect(findWindowOverlap([first, second])).toBeNull()
  })
})
