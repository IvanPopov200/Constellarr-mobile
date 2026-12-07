import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

import type { Connection } from '@/api/client'

// minted is true when this app received the token from a device sign-in or pairing, so signing out may revoke it.
// A pasted token may be shared with the owner's scripts, so it is only forgotten.
export type Saved = Connection & { minted: boolean }

const key = 'constellarr.connection'

// The browser build exists only to look at screens during development; it keeps the connection in memory only.
const web = Platform.OS === 'web'
let memory: string | null = null

export async function loadConnection(): Promise<Saved | null> {
  const stored = web ? memory : await SecureStore.getItemAsync(key)
  if (!stored) return null
  try {
    const saved = JSON.parse(stored) as Saved
    return { ...saved, minted: saved.minted === true }
  } catch {
    return null
  }
}

export async function saveConnection(connection: Saved | null) {
  const stored = connection && JSON.stringify(connection)
  if (web) memory = stored
  else if (stored) await SecureStore.setItemAsync(key, stored)
  else await SecureStore.deleteItemAsync(key)
}
