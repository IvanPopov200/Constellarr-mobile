import { revokeDevice } from '@/api/auth'
import { ApiError, type ApiClient } from '@/api/client'

// Revokes this phone's token, then forgets the connection whatever the server said.
// Resolves false when the token may still work on the server, so the person can revoke it in the web app.
export async function signOut(client: ApiClient, forget: () => Promise<void>, timeoutMs = 5000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const revoked = await revokeDevice(client, controller.signal).then(
    () => true,
    // A token the server no longer accepts is already as good as revoked.
    (error: unknown) => error instanceof ApiError && error.kind === 'unauthorized',
  )
  clearTimeout(timer)
  await forget()
  return revoked
}
