import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

import type { Connection } from '@/api/client'

const key = 'constellarr.connection'

// The browser build exists only to look at screens during development, so its storage need not be secure.
const web = Platform.OS === 'web'

export async function loadConnection(): Promise<Connection | null> {
  const stored = web ? globalThis.localStorage?.getItem(key) : await SecureStore.getItemAsync(key)
  if (!stored) return null
  try {
    return JSON.parse(stored) as Connection
  } catch {
    return null
  }
}

export async function saveConnection(connection: Connection | null) {
  if (web) {
    if (connection) globalThis.localStorage?.setItem(key, JSON.stringify(connection))
    else globalThis.localStorage?.removeItem(key)
  } else if (connection) {
    await SecureStore.setItemAsync(key, JSON.stringify(connection))
  } else {
    await SecureStore.deleteItemAsync(key)
  }
}
