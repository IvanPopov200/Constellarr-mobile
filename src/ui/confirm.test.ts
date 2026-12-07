import { Alert, Platform, type AlertButton } from 'react-native'

import { ApiError } from '@/api/client'
import { confirm, notify } from '@/ui/confirm'

const press = (call: number, label: string) => {
  const buttons = jest.mocked(Alert.alert).mock.calls[call][2] as AlertButton[]
  buttons.find((button) => button.text === label)?.onPress?.()
}

const flush = () => new Promise((resolve) => setImmediate(() => resolve(undefined)))

beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

const deleting = (action: () => Promise<unknown>) => confirm({ title: 'Delete Inception?', message: 'Its 42 GB file will be deleted from disk.', confirmLabel: 'Delete', action })

it('says what will happen and does nothing until confirmed', async () => {
  const action = jest.fn(async () => undefined)
  const result = deleting(action)
  expect(Alert.alert).toHaveBeenCalledWith('Delete Inception?', 'Its 42 GB file will be deleted from disk.', expect.arrayContaining([expect.objectContaining({ text: 'Delete', style: 'destructive' })]), expect.anything())
  press(0, 'Cancel')
  await expect(result).resolves.toBe(false)
  expect(action).not.toHaveBeenCalled()
})

it('keeps a failure on screen and can try again', async () => {
  const action = jest.fn().mockRejectedValueOnce(new ApiError('server', 'The disk is read-only.')).mockResolvedValueOnce(undefined)
  const result = deleting(action)
  press(0, 'Delete')
  await flush()
  expect(Alert.alert).toHaveBeenLastCalledWith('Delete failed', 'The disk is read-only.', expect.any(Array), expect.anything())
  press(1, 'Try again')
  await expect(result).resolves.toBe(true)
  expect(action).toHaveBeenCalledTimes(2)
})

it('keeps an action that throws before returning a promise on screen as a failure', async () => {
  const action = jest.fn(() => {
    throw new ApiError('invalid', 'Nothing is selected.')
  })
  const result = deleting(action)
  press(0, 'Delete')
  await flush()
  expect(Alert.alert).toHaveBeenLastCalledWith('Delete failed', 'Nothing is selected.', expect.any(Array), expect.anything())
  jest.mocked(Alert.alert).mock.calls[1][3]?.onDismiss?.()
  await expect(result).resolves.toBe(false)
})

it('shows a notice with the native alert', () => {
  notify('Signed out on this phone', 'The server did not confirm it.')
  expect(Alert.alert).toHaveBeenCalledWith('Signed out on this phone', 'The server did not confirm it.')
})

describe('in the browser build, where Alert.alert does nothing', () => {
  const ask = jest.fn<boolean, [string?]>()
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'web')
    ask.mockReset()
    globalThis.confirm = ask
  })

  it('resolves false when the person cancels', async () => {
    ask.mockReturnValueOnce(false)
    const action = jest.fn(async () => undefined)
    await expect(deleting(action)).resolves.toBe(false)
    expect(ask).toHaveBeenCalledWith('Delete Inception?\n\nIts 42 GB file will be deleted from disk.')
    expect(action).not.toHaveBeenCalled()
  })

  it('runs the action once confirmed, and offers a retry after a failure', async () => {
    ask.mockReturnValueOnce(true).mockReturnValueOnce(true)
    const action = jest.fn().mockRejectedValueOnce(new ApiError('server', 'The disk is read-only.')).mockResolvedValueOnce(undefined)
    await expect(deleting(action)).resolves.toBe(true)
    expect(ask).toHaveBeenLastCalledWith('Delete failed\n\nThe disk is read-only.\n\nTry again?')
    expect(action).toHaveBeenCalledTimes(2)
  })

  it('shows a notice with the browser’s own alert', () => {
    const alert = jest.fn()
    globalThis.alert = alert
    notify('Signed out on this phone', 'The server did not confirm it.')
    expect(alert).toHaveBeenCalledWith('Signed out on this phone\n\nThe server did not confirm it.')
    expect(Alert.alert).not.toHaveBeenCalled()
  })

  it('resolves false when the person gives up after a failure', async () => {
    ask.mockReturnValueOnce(true).mockReturnValueOnce(false)
    await expect(deleting(jest.fn().mockRejectedValue(new ApiError('server', 'No.')))).resolves.toBe(false)
  })
})
