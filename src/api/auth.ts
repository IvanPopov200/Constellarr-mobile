import type { ApiClient } from '@/api/client'

export type AuthUser = {
  id: string
  name: string
  active: boolean
  roles: string[]
  permissions: string[]
  createdAt: string
  lastLoginAt: string | null
  jellyfinId: string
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

export const me = (client: ApiClient, signal?: AbortSignal) => client.get<AuthUser>('/auth/me', { signal })
