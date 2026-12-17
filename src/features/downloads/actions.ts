import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import type { ApiClient } from '@/api/client'
import {
  cancelDownload,
  cancelTorrent,
  pauseAllDownloads,
  pauseDownload,
  pauseTorrent,
  recheckTorrent,
  rejectDownload,
  rejectTorrent,
  removeTorrent,
  resumeAllDownloads,
  resumeDownload,
  resumeTorrent,
  retryDownload,
  savePolicy,
  setTorrentLimits,
  type TorrentDetail,
  type TorrentJob,
  type TorrentLimits,
  type TransferPolicy,
  type TransferPolicyConfig,
} from '@/api/downloads'
import { useApi } from '@/session/session'
import { confirm, notify } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { formatBytes } from '@/ui/format'
import { keys } from '@/features/downloads/queries'
import type { Transfer, TransferAction } from '@/features/downloads/transfers'

export const actionLabels: Record<TransferAction, string> = {
  pause: 'Pause',
  resume: 'Resume',
  retry: 'Retry',
  reimport: 'Retry import',
  cancel: 'Cancel download',
  reject: 'Cancel and blocklist',
  dismiss: 'Dismiss failure',
  stopSeeding: 'Stop seeding',
  recheck: 'Recheck',
  remove: 'Remove from list',
  delete: 'Remove and delete files',
}

function callTransfer(client: ApiClient, { protocol, id }: Pick<Transfer, 'protocol' | 'id'>, action: TransferAction): Promise<unknown> {
  const usenet = protocol === 'usenet'
  switch (action) {
    case 'pause':
      return usenet ? pauseDownload(client, id) : pauseTorrent(client, id)
    case 'resume':
      return usenet ? resumeDownload(client, id) : resumeTorrent(client, id)
    case 'retry':
    case 'reimport':
      return usenet ? retryDownload(client, id) : resumeTorrent(client, id)
    case 'cancel':
    case 'dismiss':
      return usenet ? cancelDownload(client, id) : cancelTorrent(client, id)
    case 'reject':
      return usenet ? rejectDownload(client, id) : rejectTorrent(client, id)
    case 'stopSeeding':
      return setTorrentLimits(client, id, { seedRatioLimit: 0, seedTimeLimitMinutes: 0 })
    case 'recheck':
      return recheckTorrent(client, id)
    case 'remove':
    case 'delete':
      return removeTorrent(client, id, action === 'delete')
  }
}

// The server keeps a cancelled Usenet job's partial download for a day or the retention period, whichever is longer, and a
// failed one's for at least a week (downloads/storage.go), so a later Retry may start over.
const kept = 'What has downloaded so far is kept for at least a day; a Retry within that time picks up where it stopped, and one after it starts over.'

// Says exactly what an action does before it runs; pause and resume change nothing on disk and run at once.
export function actionConfirmation(transfer: Pick<Transfer, 'protocol' | 'title' | 'status' | 'bytesTotal' | 'private'>, action: TransferAction) {
  const { title } = transfer
  const usenet = transfer.protocol === 'usenet'
  const seeding = transfer.status.label === 'Seeding' ? ' and stops seeding' : ''
  switch (action) {
    case 'retry':
      return {
        title: 'Download again?',
        message: usenet
          ? `${title} goes back into the queue. It picks up where it stopped while its partial download is still kept, and starts over otherwise.`
          : `${title} goes back into the queue and picks up where it stopped.`,
        confirmLabel: 'Retry',
        destructive: false,
      }
    case 'reimport':
      return {
        title: 'Retry the import?',
        message: `${title} keeps seeding while its downloaded files are prepared for the library again. Nothing downloads again.`,
        confirmLabel: 'Retry import',
        destructive: false,
      }
    case 'cancel':
      return {
        title: 'Cancel this download?',
        message: usenet ? `${title} stops. ${kept}` : `${title} stops and stays in the list. Downloaded pieces are kept, so Retry picks up where it stopped.`,
        confirmLabel: 'Cancel download',
      }
    case 'reject':
      return {
        title: 'Cancel and blocklist?',
        message: `${title} stops and this release is blocklisted so automatic downloads try another release instead.`,
        confirmLabel: 'Cancel and blocklist',
      }
    case 'dismiss':
      return { title: 'Dismiss this failure?', message: `${title} moves to Finished. ${kept}`, confirmLabel: 'Dismiss', destructive: false }
    case 'stopSeeding':
      return {
        title: 'Stop seeding now?',
        message: transfer.private
          ? 'This is a private torrent. Stopping before the tracker’s ratio and seed time can count as a hit-and-run.'
          : 'The seed limits drop to zero, so this torrent finishes and frees its upload.',
        confirmLabel: 'Stop seeding',
        destructive: Boolean(transfer.private),
      }
    case 'recheck':
      return {
        title: 'Recheck the downloaded data?',
        message: 'Every piece is verified again from disk. The torrent is queued and picks up any missing pieces.',
        confirmLabel: 'Recheck',
        destructive: false,
      }
    case 'remove':
      return {
        title: 'Remove this torrent?',
        message: `${title} leaves the list${seeding}. Its downloaded files stay on disk.`,
        confirmLabel: 'Remove',
      }
    case 'delete': {
      const size = transfer.bytesTotal > 0 ? ` (${formatBytes(transfer.bytesTotal)})` : ''
      return {
        title: 'Remove and delete files?',
        message: `${title} leaves the list${seeding}, and its downloaded files${size} are deleted from disk. Copies already imported into the library stay.`,
        confirmLabel: 'Delete files',
      }
    }
    default:
      return null
  }
}

export function queuePauseLabel(policy: TransferPolicy) {
  if (policy.config.paused) return 'Resume all'
  return policy.effective.paused ? 'Keep paused' : 'Pause all'
}

// Resuming the queue starts every waiting transfer, including queued ones nobody has started yet; pausing runs at once.
export const queuePauseConfirmation = (pause: boolean) =>
  pause
    ? null
    : {
        title: 'Resume all transfers?',
        message: 'Queued and held Usenet downloads and torrents start downloading, unless the schedule or low disk space still holds them. Transfers you paused one by one stay paused.',
        confirmLabel: 'Resume all',
        destructive: false,
      }

// Every write runs through useMutation so a 401 or 403 triggers the session's account re-check.
export function useQueuePause() {
  const client = useApi()
  const queries = useQueryClient()
  const [busy, setBusy] = useState(false)
  const mutation = useMutation({
    mutationFn: (pause: boolean) => (pause ? pauseAllDownloads(client) : resumeAllDownloads(client)),
    onSuccess: async (next) => {
      queries.setQueryData(keys.policy, next)
      await Promise.all([queries.invalidateQueries({ queryKey: ['downloads'] }), queries.invalidateQueries({ queryKey: ['torrents'] })])
    },
  })

  const toggle = async (policy: TransferPolicy) => {
    const pause = !policy.config.paused
    const ask = queuePauseConfirmation(pause)
    const run = async () => {
      const next = await mutation.mutateAsync(pause)
      if (!pause && next.effective.paused) {
        notify(
          'Downloads resumed',
          next.effective.held ? 'Resumed, but low disk space still holds downloads.' : 'Resumed, but the schedule keeps downloads paused for now.',
        )
      }
    }
    setBusy(true)
    try {
      if (ask) return await confirm({ ...ask, action: run })
      try {
        await run()
        return true
      } catch (error) {
        notify('Pause failed', describeError(error).note)
        return false
      }
    } finally {
      setBusy(false)
    }
  }

  return { toggle, busy: busy || mutation.isPending }
}

export function useSavePolicy() {
  const client = useApi()
  const queries = useQueryClient()
  return useMutation({
    mutationFn: (config: TransferPolicyConfig) => savePolicy(client, config),
    onSuccess: async (next) => {
      queries.setQueryData(keys.policy, next)
      await Promise.all([queries.invalidateQueries({ queryKey: ['downloads'] }), queries.invalidateQueries({ queryKey: ['torrents'] })])
    },
  })
}

export function useTransferAction() {
  const client = useApi()
  const queries = useQueryClient()
  const [pending, setPending] = useState<{ key: string; action: TransferAction } | null>(null)
  const mutation = useMutation({
    mutationFn: ({ transfer, action }: { transfer: Transfer; action: TransferAction }) => callTransfer(client, transfer, action),
    onSuccess: async (_, { transfer }) => {
      const root = transfer.protocol === 'usenet' ? 'downloads' : 'torrents'
      await queries.invalidateQueries({ queryKey: [root] })
    },
  })

  const run = async (transfer: Transfer, action: TransferAction) => {
    const key = `${transfer.protocol}:${transfer.id}`
    const execute = () => mutation.mutateAsync({ transfer, action })
    const ask = actionConfirmation(transfer, action)
    setPending({ key, action })
    try {
      if (ask) return await confirm({ ...ask, action: execute })
      try {
        await execute()
        return true
      } catch (error) {
        notify(`${actionLabels[action]} failed`, describeError(error).note)
        return false
      }
    } finally {
      setPending(null)
    }
  }

  return {
    run,
    pending,
    isBusy: (transfer: Pick<Transfer, 'protocol' | 'id'>, action?: TransferAction) =>
      pending !== null && pending.key === `${transfer.protocol}:${transfer.id}` && (action === undefined || pending.action === action),
  }
}

export function useClearFinishedTorrents() {
  const client = useApi()
  const queries = useQueryClient()
  const [busy, setBusy] = useState(false)
  const mutation = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => removeTorrent(client, id, false)))
      await queries.invalidateQueries({ queryKey: ['torrents'] })
      const failed = results.filter((result) => result.status === 'rejected').length
      if (failed > 0) throw new Error(`${failed} of ${ids.length} could not be cleared. Try again.`)
    },
  })

  const clear = async (ids: string[]) => {
    if (ids.length === 0) return false
    setBusy(true)
    try {
      return await confirm({
        title: `Clear ${ids.length} finished ${ids.length === 1 ? 'torrent' : 'torrents'}?`,
        message: 'They leave this list. Downloaded files stay on disk, and failed or cancelled torrents stay so you can retry them.',
        confirmLabel: 'Clear',
        destructive: false,
        action: () => mutation.mutateAsync(ids),
      })
    } finally {
      setBusy(false)
    }
  }

  return { clear, busy: busy || mutation.isPending }
}

export function useTorrentSeedLimits(id: string) {
  const client = useApi()
  const queries = useQueryClient()
  return useMutation({
    mutationFn: (limits: TorrentLimits) => setTorrentLimits(client, id, limits),
    onSuccess: async (job: TorrentJob) => {
      queries.setQueryData<TorrentDetail | undefined>(keys.torrent(id), (current) => (current ? { ...current, job } : current))
      queries.setQueryData<TorrentJob[] | undefined>(keys.torrents, (current) =>
        current?.map((item) => (item.id === job.id ? { ...job, link: job.link ?? item.link } : item)),
      )
      await queries.invalidateQueries({ queryKey: ['torrents'] })
    },
  })
}
