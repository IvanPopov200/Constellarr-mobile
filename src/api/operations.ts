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
