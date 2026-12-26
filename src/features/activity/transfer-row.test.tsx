import { fireEvent, render, screen } from '@testing-library/react-native'

import type { Permission } from '@/api/auth'
import { TransferRow } from '@/features/activity/transfer-row'
import { fromJob } from '@/features/activity/transfers'

const mockPush = jest.fn()
let mockPermissions: Permission[] = ['downloads.read', 'library.read', 'library.write']

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/ui/poster', () => ({ Poster: () => null }))
jest.mock('@/ui/icon', () => ({ Icon: () => null }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/session/session', () => ({ useSession: () => ({ can: (perm: Permission) => mockPermissions.includes(perm) }) }))

const failedTransfer = fromJob(
  {
    id: 'u1',
    protocol: 'usenet',
    releaseId: 'r1',
    title: 'Heat.1995.2160p',
    status: 'failed',
    bytesDone: 0,
    bytesTotal: 1000,
    segmentsDone: 0,
    segmentsTotal: 0,
    missingSegments: 0,
    bytesPerSecond: 0,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:05:00Z',
    error: 'too many missing articles',
    files: [],
    link: { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'pending' },
  },
  false,
)

beforeEach(() => {
  mockPush.mockReset()
  mockPermissions = ['downloads.read', 'library.read', 'library.write']
})

describe('TransferRow recovery action', () => {
  it('offers Choose another release on linked failed rows and opens the release picker directly', async () => {
    await render(<TransferRow transfer={failedTransfer} />)
    const button = screen.getByLabelText('Choose another release for Heat')
    await fireEvent.press(button, { stopPropagation: jest.fn() })
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/manage', params: { kind: 'movie', id: 'm1', releases: '1' } })
  })

  it('hides Choose another release without library.write or library.read', async () => {
    mockPermissions = ['downloads.read', 'library.read']
    const first = await render(<TransferRow transfer={failedTransfer} />)
    expect(screen.queryByText('Choose another release')).toBeNull()
    await first.unmount()

    mockPermissions = ['downloads.read', 'library.write']
    const second = await render(<TransferRow transfer={failedTransfer} />)
    expect(screen.queryByText('Choose another release')).toBeNull()
    await second.unmount()
  })

  it('offers inline pause/resume on active rows and retry on failed rows only with downloads.write', async () => {
    const active = fromJob(
      {
        id: 'u2',
        protocol: 'usenet',
        releaseId: 'r2',
        title: 'Heat.1995.1080p',
        status: 'downloading',
        bytesDone: 500,
        bytesTotal: 1000,
        segmentsDone: 0,
        segmentsTotal: 0,
        missingSegments: 0,
        bytesPerSecond: 100,
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:05:00Z',
        files: [],
      },
      false,
    )
    const onAction = jest.fn()
    mockPermissions = ['downloads.read']
    const readOnly = await render(<TransferRow transfer={active} onAction={onAction} />)
    expect(screen.queryByLabelText('Pause Heat.1995.1080p')).toBeNull()
    await readOnly.unmount()

    mockPermissions = ['downloads.read', 'downloads.write']
    const activeRow = await render(<TransferRow transfer={active} onAction={onAction} />)
    await fireEvent.press(screen.getByLabelText('Pause Heat.1995.1080p'), { stopPropagation: jest.fn() })
    expect(onAction).toHaveBeenCalledWith(active, 'pause')
    await activeRow.unmount()

    const failedRow = await render(<TransferRow transfer={failedTransfer} onAction={onAction} />)
    await fireEvent.press(screen.getByLabelText('Retry Heat'), { stopPropagation: jest.fn() })
    expect(onAction).toHaveBeenCalledWith(failedTransfer, 'retry')
    await failedRow.unmount()
  })
})
