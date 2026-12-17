import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import type { Permission } from '@/api/auth'
import type { TransferPolicy, TransferPolicyConfig } from '@/api/downloads'
import { PolicyScreen } from '@/features/downloads/policy-screen'

const mockBack = jest.fn()
const mockPut = jest.fn()
const mockGet = jest.fn()
let mockPermissions: Permission[] = ['downloads.read', 'settings.read', 'settings.write']

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/ui/icon', () => ({ Icon: () => null }))
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ back: mockBack }),
}))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/session/session', () => ({
  useApi: () => ({ get: mockGet, put: mockPut }),
  useSession: () => ({
    user: { id: 'u1', name: 'Admin' },
    can: (perm: Permission) => mockPermissions.includes(perm),
  }),
}))

const samplePolicy = (overrides: Partial<TransferPolicyConfig> = {}): TransferPolicy => ({
  config: {
    paused: true,
    timezone: 'UTC',
    connectionMbps: 0,
    limit: { mode: 'unlimited', value: 0 },
    scheduleEnabled: false,
    outsideSchedule: 'normal',
    windows: [],
    ...overrides,
  },
  effective: {
    paused: overrides.paused ?? true,
    reason: 'paused manually',
    limitBytesPerSecond: 0,
  },
})

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } })
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>
}

beforeEach(() => {
  mockBack.mockReset()
  mockPut.mockReset()
  mockGet.mockReset()
  mockPermissions = ['downloads.read', 'settings.read', 'settings.write']
})

describe('PolicyScreen', () => {
  it('blocks access without settings.read or settings.write', async () => {
    mockPermissions = ['downloads.read']
    mockGet.mockResolvedValue(samplePolicy())
    await render(wrap(<PolicyScreen />))
    expect(screen.getByText('You don’t have access to speed and schedule')).toBeTruthy()
  })

  it('shows a read-only notice and hides Save when only settings.read is granted', async () => {
    mockPermissions = ['downloads.read', 'settings.read']
    mockGet.mockResolvedValue(samplePolicy())
    await render(wrap(<PolicyScreen />))
    expect(await screen.findByText('Your role can view these settings but not change them.')).toBeTruthy()
    expect(screen.queryByText('Save')).toBeNull()
  })

  it('saves a fixed speed preset and weekly schedule preset while preserving paused', async () => {
    const initial = samplePolicy({ paused: true })
    mockGet.mockResolvedValue(initial)
    mockPut.mockImplementation(async (_path: string, body: TransferPolicyConfig) => ({
      config: body,
      effective: initial.effective,
    }))

    await render(wrap(<PolicyScreen />))
    await screen.findByText('Speed cap')

    await fireEvent.press(screen.getByText('Fixed'))
    await fireEvent.press(screen.getByText('5 MB/s'))
    await fireEvent(screen.getByLabelText('Weekly schedule'), 'valueChange', true)
    await fireEvent.press(screen.getByText('Pause overnight'))
    await fireEvent.press(screen.getByLabelText('Save'))

    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))
    const [path, saved] = mockPut.mock.calls[0] as [string, TransferPolicyConfig]
    expect(path).toBe('/downloads/policy')
    expect(saved.paused).toBe(true)
    expect(saved.limit).toEqual({ mode: 'kbps', value: 5 * 1024 })
    expect(saved.scheduleEnabled).toBe(true)
    expect(saved.windows).toHaveLength(1)
    expect(saved.windows[0]).toMatchObject({ name: 'Quiet hours', start: '23:00', end: '07:00', action: 'paused' })
    expect(mockBack).toHaveBeenCalledTimes(1)
  })
})
