import { act, fireEvent, render, screen } from '@testing-library/react-native'

import { pair } from '@/api/auth'
import { ConnectScreen } from '@/features/onboarding/connect-screen'
import { UndoFailed } from '@/session/credentials'

// This case opens the screen from a Connect a phone link with a connect that fails, so it has its own mocks and file.
let refuse!: () => void
const mockConnect = jest.fn(() => new Promise<void>((_, reject) => (refuse = () => reject(new UndoFailed()))))
let mockParams: Record<string, string> = { server: 'https://nas.example.com', code: 'AAAA' }

jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/session/session', () => ({ useSession: () => ({ connect: mockConnect }) }))
jest.mock('@/api/auth', () => ({ status: jest.fn(), signIn: jest.fn(), pair: jest.fn() }))

it('still warns about a cancelled pairing the keystore kept after a newer link replaced the form', async () => {
  jest.mocked(pair).mockResolvedValue({ token: 'ctlr_paired' } as never)
  const view = await render(<ConnectScreen />)
  // The press resolves only with the pairing, which this test holds open; its act ends inside this one, so none overlap.
  let pressed!: Promise<unknown>
  await act(async () => {
    pressed = fireEvent.press(screen.getByRole('button', { name: 'Pair this phone' }))
  })
  expect(mockConnect).toHaveBeenCalled()

  mockParams = { server: 'https://nas.example.com', code: 'BBBB' }
  await view.rerender(<ConnectScreen />)
  await act(async () => {
    refuse()
    await pressed
  })
  expect(screen.getByText('Cancelled sign-in kept')).toBeTruthy()
})
