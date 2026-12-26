import { getAppleStoreEnvironmentAsync } from 'expo-application'
import { setExtraParamAsync } from 'expo-updates'

import { followTestFlight } from './beta-updates'

jest.mock('expo-application', () => ({ getAppleStoreEnvironmentAsync: jest.fn() }))
jest.mock('expo-updates', () => ({ getExtraParamsAsync: jest.fn(), setExtraParamAsync: jest.fn() }))

it.each([
  ['sandbox', [['channel', 'beta']]],
  ['production', [['channel', null]]],
  ['xcode', [['channel', null]]],
  [null, []],
])('asks for the updates that belong to %s', async (store, asked) => {
  jest.mocked(getAppleStoreEnvironmentAsync).mockResolvedValue(store as 'sandbox')
  jest.mocked(setExtraParamAsync).mockClear()
  await followTestFlight()
  expect(jest.mocked(setExtraParamAsync).mock.calls).toEqual(asked)
})
