import type { ApiClient } from '@/api/client'

// Alert rules with their live state. Mirrors backend/internal/operations/api.go (alertStateView) and
// frontend/src/lib/operations-api.ts; needs monitoring.read.

export type AlertSeverity = 'info' | 'warning' | 'critical'

export type AlertName = 'filesystem_low_space' | 'provider_failures' | 'download_import_failures' | 'job_stuck' | 'db_health'

export type Alert = {
  name: AlertName | (string & {})
  enabled: boolean
  severity: AlertSeverity
  firing: boolean
  // Free bytes for low space, a count for the others.
  value: number
  // The server's sentence, e.g. "3 download or import failures in the last 60 minutes."
  message?: string
  since?: string
}

// The rules that are firing now.
export async function firingAlerts(client: ApiClient, signal?: AbortSignal) {
  const { alerts } = await client.get<{ alerts: Alert[] | null }>('/operations/alerts', { signal })
  return (alerts ?? []).filter((alert) => alert.enabled && alert.firing)
}

// Keep only the public build number from the monitoring response.
export const serverVersion = async (client: ApiClient, signal?: AbortSignal) =>
  (await client.get<{ version: string }>('/operations/about', { signal })).version

// Whether this server erases a deleted file and can delete a single one, which it does from v0.1.0-alpha.20. Older servers move
// files to a recycle folder. A build that names no release, such as "dev", counts as older, so nothing false is ever promised.
export function erasesFiles(version: string) {
  const [, major, minor, patch, alpha] = /^v?(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?/.exec(version) ?? []
  const release = Number(major) * 1e6 + Number(minor) * 1e3 + Number(patch)
  return release > 1000 || (release === 1000 && (alpha === undefined || Number(alpha) >= 20))
}
