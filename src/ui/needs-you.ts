import { useQuery } from '@tanstack/react-query'

import type { Job, TorrentJob } from '@/api/downloads'
import { firingAlerts, type Alert } from '@/api/operations'
import { listRequests, type MediaRequest } from '@/api/requests'
import { transferKeys, transferLoaders } from '@/api/transfer-progress'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { requesterName } from '@/ui/request-status'

export type Warning = { key: string; title: string; detail: string; tone: 'destructive' | 'signal'; downloads: boolean }

// What waits for the person: requests only they can answer, server warnings, and downloads that failed.
export type NeedsYou = { requests: MediaRequest[]; warnings: Warning[]; failed: string[]; count: number }

// Each rule in the web app's words, and whether Downloads is where it is dealt with; the rest is fixed in the web app.
const rules: Record<string, { title: string; downloads?: boolean }> = {
  filesystem_low_space: { title: 'Low disk space', downloads: true },
  provider_failures: { title: 'Provider failures' },
  download_import_failures: { title: 'Download and import failures', downloads: true },
  job_stuck: { title: 'Stuck downloads', downloads: true },
  db_health: { title: 'Database unreachable' },
}
const severity = { critical: 0, warning: 1, info: 2 }

const sentence = (text = '') => text.charAt(0).toUpperCase() + text.slice(1)

// Firing alerts, most severe first, then a disk-space hold. mayOpen says whether the account may open Downloads.
export function serverWarnings(alerts: Alert[], diskHold: string | undefined, mayOpen: boolean): Warning[] {
  const warnings = [...alerts]
    .sort((a, b) => (severity[a.severity] ?? 1) - (severity[b.severity] ?? 1))
    .map((alert): Warning => {
      const rule = rules[alert.name]
      const downloads = mayOpen && !!rule?.downloads
      return { key: alert.name, title: rule?.title ?? sentence(alert.name.replace(/_/g, ' ')), detail: `${alert.message ?? ''}${downloads ? '' : ' Open System health in the web app.'}`.trim(), tone: alert.severity === 'critical' ? 'destructive' : 'signal', downloads }
    })
  if (diskHold && !alerts.some((alert) => alert.name === 'filesystem_low_space')) warnings.push({ key: 'disk', title: 'Waiting for disk space', detail: sentence(diskHold), tone: 'signal', downloads: true })
  return warnings
}

// The names of failed downloads and imports nobody has dealt with, the ones Downloads lists under Needs attention.
export const failedDownloads = (jobs: Job[], torrents: TorrentJob[]) => [
  ...jobs.filter((job) => (job.status === 'failed' && !job.replaced) || (job.status === 'completed' && job.link?.import === 'failed')).map((job) => job.link?.title ?? job.title),
  ...torrents
    .filter(({ status, processing, link }) => {
      if (processing?.state === 'pending' || processing?.state === 'running') return false
      return processing?.state === 'failed' || status === 'failed' || ((status === 'seeding' || status === 'completed') && link?.import === 'failed')
    })
    .map((torrent) => torrent.link?.title ?? (torrent.title || torrent.name || torrent.infoHash)),
]

const kinds = { movie: 'movies', tv: 'series', music: 'albums' }

// Everything that waits, in one line for Home.
export function headline({ requests, warnings, failed, count }: NeedsYou) {
  if (requests.length === count) {
    const names = new Set(requests.map((request) => requesterName(request)))
    if (names.size > 1) return `${count} requests to review`
    const types = [...new Set(requests.map((request) => request.mediaType))]
    return `${[...names][0]} asked for ${count === 1 ? requests[0].title : `${count} ${types.length === 1 ? kinds[types[0]] : 'titles'}`}`
  }
  if (failed.length === count) return count === 1 ? `${failed[0]} failed to download` : `${count} downloads failed`
  return count === 1 ? warnings[0].title : `${count} things need you`
}

const none: never[] = []

// Shared by the Activity tab's badge, Home's line and Activity itself, so all three agree. Data a permission no longer allows,
// or whose last load failed, counts for nothing.
export function useNeedsYou() {
  const client = useApi()
  const { can } = useSession()
  const [review, monitoring, downloads] = [can('requests.approve'), can('monitoring.read'), can('downloads.read')]
  const refetchInterval = usePollInterval(60_000)
  const requests = useQuery({ queryKey: ['requests', 'review'], queryFn: ({ signal }) => listRequests(client, { status: 'pending', limit: 50 }, signal), enabled: review, refetchInterval })
  const alerts = useQuery({ queryKey: ['alerts', 'firing'], queryFn: ({ signal }) => firingAlerts(client, signal), enabled: monitoring, refetchInterval })
  const usenet = useQuery({ queryKey: transferKeys.usenet, queryFn: ({ signal }) => transferLoaders.usenet(client, signal), enabled: downloads, refetchInterval })
  const torrents = useQuery({ queryKey: transferKeys.torrents, queryFn: ({ signal }) => transferLoaders.torrents(client, signal), enabled: downloads, refetchInterval })
  const policy = useQuery({ queryKey: transferKeys.policy, queryFn: ({ signal }) => transferLoaders.policy(client, signal), enabled: downloads, refetchInterval })

  const pending = (review && !requests.isError && requests.data?.requests) || none
  const firing = (monitoring && !alerts.isError && alerts.data) || none
  const effective = downloads && !policy.isError ? policy.data?.effective : undefined
  const warnings = serverWarnings(firing, effective?.held ? effective.reason : undefined, downloads)
  const failed = failedDownloads((downloads && !usenet.isError && usenet.data) || none, (downloads && !torrents.isError && torrents.data) || none)
  const waiting: NeedsYou = { requests: pending, warnings, failed, count: pending.length + warnings.length + failed.length }
  return { waiting, requests, alerts }
}
