import { useQueryClient } from '@tanstack/react-query'
import { Alert } from 'react-native'

import {
  cancelDownload,
  cancelTorrent,
  pauseDownload,
  pauseTorrent,
  removeTorrent,
  resumeDownload,
  resumeTorrent,
  retryDownload,
} from '@/api/downloads'
import type { ApiClient } from '@/api/client'
import { useApi } from '@/session/session'
import { confirm } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { formatBytes } from '@/ui/format'
import type { Action, Transfer } from '@/features/downloads/transfers'

export const actionLabels: Record<Action, string> = {
  pause: 'Pause',
  resume: 'Resume',
  retry: 'Retry',
  reimport: 'Retry import',
  cancel: 'Cancel download',
  dismiss: 'Dismiss failure',
  remove: 'Remove from list',
  delete: 'Remove and delete files',
}

function call(client: ApiClient, { protocol, id }: Transfer, action: Action): Promise<unknown> {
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
    case 'remove':
    case 'delete':
      return removeTorrent(client, id, action === 'delete')
  }
}

// The server keeps a cancelled Usenet job's partial download for a day or the retention period, whichever is longer, and a
// failed one's for at least a week (downloads/storage.go), so a later Retry may start over.
const kept = 'What has downloaded so far is kept for at least a day; a Retry within that time picks up where it stopped, and one after it starts over.'

// Says exactly what an action does before it runs; pause and resume change nothing on disk and run at once.
export function confirmation(transfer: Transfer, action: Action) {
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
      return { title: 'Retry the import?', message: `${title} keeps seeding while its downloaded files are prepared for the library again. Nothing downloads again.`, confirmLabel: 'Retry import', destructive: false }
    case 'cancel':
      return {
        title: 'Cancel this download?',
        message: usenet ? `${title} stops. ${kept}` : `${title} stops and stays in the list. Downloaded pieces are kept, so Retry picks up where it stopped.`,
        confirmLabel: 'Cancel download',
      }
    case 'dismiss':
      return { title: 'Dismiss this failure?', message: `${title} moves to Finished. ${kept}`, confirmLabel: 'Dismiss', destructive: false }
    case 'remove':
      return { title: 'Remove this torrent?', message: `${title} leaves the list${seeding}. Its downloaded files stay on disk.`, confirmLabel: 'Remove' }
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

// Runs one action on a transfer, asking first where it matters; resolves true once it happened.
export function useTransferAction() {
  const client = useApi()
  const queries = useQueryClient()
  return async (transfer: Transfer, action: Action) => {
    const run = async () => {
      await call(client, transfer, action)
      await queries.invalidateQueries({ queryKey: [transfer.protocol === 'usenet' ? 'downloads' : 'torrents'] })
    }
    const ask = confirmation(transfer, action)
    if (ask) return confirm({ ...ask, action: run })
    try {
      await run()
      return true
    } catch (error) {
      Alert.alert(`${actionLabels[action]} failed`, describeError(error).note)
      return false
    }
  }
}
