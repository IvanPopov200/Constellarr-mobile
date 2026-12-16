import { act, fireEvent, render, screen } from '@testing-library/react-native'

import { signIn, status } from '@/api/auth'
import { ApiError } from '@/api/client'
import { ConnectScreen } from '@/features/onboarding/connect-screen'

// As the session does, a cancelled connection is refused rather than saved.
const mockConnected: unknown[] = []
const mockConnect = jest.fn(async (connection: unknown, signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  mockConnected.push(connection)
})

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/session/session', () => ({ useSession: () => ({ connect: mockConnect }) }))
jest.mock('@/api/auth', () => ({ ...jest.requireActual('@/api/auth'), status: jest.fn(), signIn: jest.fn(), pair: jest.fn() }))

it('drops a password sign-in still under way when the person switches to a pairing code', async () => {
  jest.mocked(status).mockResolvedValue({ setupRequired: false, jellyfin: false } as never)
  let answer!: (value: { token: string }) => void
  let signal: AbortSignal | undefined
  jest.mocked(signIn).mockImplementation((_, __, abort) => {
    signal = abort
    return new Promise((resolve) => (answer = resolve)) as never
  })
  await render(<ConnectScreen />)
  await fireEvent.changeText(screen.getByLabelText('Server address'), 'https://nas.example.com')
  await fireEvent.press(screen.getByText('Continue'))
  await fireEvent.changeText(screen.getByLabelText('Name'), 'ivan')
  await fireEvent.changeText(screen.getByLabelText('Password'), 'secret')
  // The press resolves only with the sign-in, which this test holds open; its act ends inside this one, so none overlap.
  let pressed!: Promise<unknown>
  await act(async () => {
    pressed = fireEvent.press(screen.getByRole('button', { name: 'Sign in' }))
  })
  expect(signIn).toHaveBeenCalled()

  await fireEvent.press(screen.getByText('Code'))
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    answer({ token: 'ctlr_late' })
    await pressed
  })
  expect(mockConnected).toEqual([])
  expect(screen.queryByText(/could not|failed/i)).toBeNull()
})

it('accepts a name without a password only with Jellyfin, and offers the older account selector only on an explicit method rejection', async () => {
  jest.mocked(status).mockResolvedValueOnce({ setupRequired: false, jellyfin: false }).mockResolvedValueOnce({ setupRequired: false, jellyfin: true })
  jest.mocked(signIn)
    .mockRejectedValueOnce(new ApiError('invalid', 'the name or password is incorrect', 400))
    .mockRejectedValueOnce(new ApiError('invalid', 'method must be local or jellyfin', 400))
  await render(<ConnectScreen />)
  await fireEvent.changeText(screen.getByLabelText('Server address'), 'https://nas.example.com')
  await fireEvent.press(screen.getByText('Continue'))
  await fireEvent.changeText(screen.getByLabelText('Name'), 'viewer')
  const submit = () => screen.getByRole('button', { name: 'Sign in' })
  expect(submit()).toBeDisabled()
  await fireEvent.press(screen.getByText('Change'))
  await fireEvent.press(screen.getByText('Continue'))
  await fireEvent.changeText(screen.getByLabelText('Name'), 'viewer')
  await fireEvent.press(submit())
  expect(signIn).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ name: 'viewer', password: '', method: undefined }), expect.anything())
  expect(screen.queryByText('Jellyfin')).toBeNull()
  await fireEvent.press(submit())
  expect(screen.getByText('Jellyfin')).toBeTruthy()
})
