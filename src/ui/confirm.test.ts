import { Alert, type AlertButton } from 'react-native'

import { ApiError } from '@/api/client'
import { confirm } from '@/ui/confirm'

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
