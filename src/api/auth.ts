import { ApiError, type ApiClient } from '@/api/client'

export type AuthUser = {
  id: string
  name: string
  active: boolean
  roles: string[]
  permissions: string[]
  createdAt: string
  lastLoginAt: string | null
  jellyfinId: string
  jellyfinRemoved?: boolean
  hasPassword: boolean
}

export type Permission =
  | 'library.read'
  | 'library.write'
  | 'downloads.read'
  | 'downloads.write'
  | 'requests.read'
  | 'requests.write'
  | 'requests.approve'
  | 'subtitles.read'
  | 'subtitles.write'
  | 'settings.read'
  | 'settings.write'
  | 'users.manage'
  | 'migration.manage'
  | 'backups.manage'
  | 'monitoring.read'

// What a signed-out phone learns about a server before choosing how to sign in.
export type AuthStatus = { setupRequired: boolean; jellyfin: boolean }

export type SignInMethod = 'local' | 'jellyfin'

// A device token issued to this phone; the user it carries has no permissions filled in, so read /auth/me afterwards.
export type DeviceAccess = { user: AuthUser; token: string; id: string }

export const me = (client: ApiClient, signal?: AbortSignal) => client.get<AuthUser>('/auth/me', { signal })

// Public, so it doubles as the check that an address is a reachable Constellarr server.
export async function status(client: ApiClient, signal?: AbortSignal): Promise<AuthStatus> {
  const answer = await client.get<Partial<AuthStatus> | undefined>('/auth/status', { signal }).catch((error: unknown) => {
    throw error instanceof ApiError && (error.kind === 'notFound' || error.kind === 'unauthorized') ? notConstellarr() : error
  })
  if (typeof answer?.setupRequired !== 'boolean') throw notConstellarr()
  return { setupRequired: answer.setupRequired, jellyfin: answer.jellyfin === true }
}

const notConstellarr = () => new ApiError('notFound', 'This address answers, but not as a Constellarr server.', 404)

// Older servers reject an omitted method before checking either credential.
export const requiresSignInMethod = (error: unknown) =>
  error instanceof ApiError && error.status === 400 && error.message === 'method must be local or jellyfin'

export const signIn = (client: ApiClient, input: { name: string; password: string; method?: SignInMethod; device: string }, signal?: AbortSignal) =>
  client.post<DeviceAccess>('/auth/devices', input, { signal })

export const pair = (client: ApiClient, input: { code: string; device: string }, signal?: AbortSignal) => client.post<DeviceAccess>('/auth/devices/pair', input, { signal })

export const revokeDevice = (client: ApiClient, signal?: AbortSignal) => client.delete<void>('/auth/devices/current', { signal })
