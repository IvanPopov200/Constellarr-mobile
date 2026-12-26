import { getAppleStoreEnvironmentAsync } from 'expo-application'
import { getExtraParamsAsync, setExtraParamAsync } from 'expo-updates'

// Testers get an update before everyone else: the app tells the update server from its next check on.
// iOS answers null, against its type, until something has been set.
export const betaUpdates = async () => (await getExtraParamsAsync())?.channel === 'beta'
export const setBetaUpdates = (on: boolean) => setExtraParamAsync('channel', on ? 'beta' : null)

// TestFlight and the App Store install the same build, so an iPhone is a tester while the app comes from TestFlight.
// Android cannot tell, so people choose in their account. Without an answer the last one stands.
export async function followTestFlight() {
  const store = await getAppleStoreEnvironmentAsync()
  if (store) await setBetaUpdates(store === 'sandbox')
}
