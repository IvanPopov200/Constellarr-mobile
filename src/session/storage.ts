import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

import type { Connection } from '@/api/client'
import { normalizeServerURL } from '@/session/setup'

// minted is true when this app received the token from a device sign-in or pairing, so signing out may revoke it.
// A pasted token may be shared with the owner's scripts, so it is only forgotten.
export type Saved = Connection & { minted: boolean }

const key = 'constellarr.connection'

// The browser build exists only to look at screens during development; it keeps the connection in memory only.
const web = Platform.OS === 'web'
let memory: string | null = null

// A saved address this version no longer accepts, such as one with a .. segment saved before addresses were checked.
// Its token is never sent there, so the phone opens signed out and says why.
export class SavedAddressRefused extends Error {
  constructor(serverURL: string) {
    super(`The saved server address, ${serverURL}, cannot be used as written, so the app did not contact it. Connect again with your server's address.`)
  }
}

export async function loadConnection(): Promise<Saved | null> {
  const stored = web ? memory : await SecureStore.getItemAsync(key)
  if (!stored) return null
  let saved: Saved
  try {
    saved = JSON.parse(stored) as Saved
  } catch {
    return null
  }
  const address = normalizeServerURL(String(saved.serverURL))
  if ('error' in address) throw new SavedAddressRefused(String(saved.serverURL))
  return { ...saved, serverURL: address.value, minted: saved.minted === true }
}

export async function saveConnection(connection: Saved | null) {
  const stored = connection && JSON.stringify(connection)
  if (web) memory = stored
  else if (stored) await SecureStore.setItemAsync(key, stored)
  else await SecureStore.deleteItemAsync(key)
}
