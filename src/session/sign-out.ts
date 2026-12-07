import { revokeDevice } from '@/api/auth'
import { ApiError, type ApiClient } from '@/api/client'
import type { Saved } from '@/session/storage'

// revoked: the server revoked this phone's token. unrevoked: it could not, so the token may still work. kept: the token
// was pasted, may be shared with scripts, and was only forgotten on this phone.
export type SignOut = 'revoked' | 'unrevoked' | 'kept'

// Forgets the connection first, which stops queries, the event stream, and checks at once, then revokes a token this app
// minted with the client captured beforehand.
export async function signOut(connection: Saved, client: ApiClient, forget: (connection: Saved) => Promise<void>, timeoutMs = 5000): Promise<SignOut> {
  void forget(connection)
  if (!connection.minted) return 'kept'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const revoked = await revokeDevice(client, controller.signal).then(
    () => true,
    // A token the server no longer accepts is already as good as revoked.
    (error: unknown) => error instanceof ApiError && error.kind === 'unauthorized',
  )
  clearTimeout(timer)
  return revoked ? 'revoked' : 'unrevoked'
}
