import { revokeDevice } from '@/api/auth'
import { ApiError, type ApiClient } from '@/api/client'
import { reportsSent } from '@/api/playback'
import type { Saved } from '@/session/storage'

// token: revoked by the server; unrevoked when it could not be, so it may still work; kept when it was pasted, may be
// shared with scripts, and was only forgotten. forgotten is false when the keystore kept the connection for the next launch.
export type SignOut = { token: 'revoked' | 'unrevoked' | 'kept'; forgotten: boolean }

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
// How long, in milliseconds, music gets to notice the sign-out, and its last report to go out.
const closing = 100
const reporting = 2000

// Forgets the connection first, which stops queries, the event stream, music, and checks at once, then revokes a token this app
// minted with the client captured beforehand. Revoking also ends the Jellyfin sign-in, so the stopped song's report goes first.
export async function signOut(connection: Saved, client: ApiClient, forget: (connection: Saved) => Promise<boolean>, timeoutMs = 5000): Promise<SignOut> {
  const forgotten = forget(connection)
  if (!connection.minted) return { token: 'kept', forgotten: await forgotten }
  await wait(closing)
  await Promise.race([reportsSent(), wait(reporting)])
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const revoked = await revokeDevice(client, controller.signal).then(
    () => true,
    // A token the server no longer accepts is already as good as revoked.
    (error: unknown) => error instanceof ApiError && error.kind === 'unauthorized',
  )
  clearTimeout(timer)
  return { token: revoked ? 'revoked' : 'unrevoked', forgotten: await forgotten }
}

// What the person must know after signing out, or null when it went as promised.
export function signOutNote({ token, forgotten }: SignOut) {
  const notes = [
    !forgotten && 'This phone could not delete its saved connection, so it may be signed in again the next time the app opens.',
    token === 'unrevoked' && 'Revocation could not be confirmed: the server did not answer, so this phone’s token may still work. Revoke it in the web app under Settings → Connect a phone.',
    !forgotten && token === 'kept' && 'The pasted token was not revoked; revoke it in the web app if nothing else needs it.',
  ].filter(Boolean)
  return notes.length ? { title: forgotten ? 'Signed out on this phone' : 'Sign-out may not last', message: notes.join(' ') } : null
}
