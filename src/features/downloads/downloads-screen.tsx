import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function DownloadsScreen() {
  return (
    <Screen>
      <EmptyState title="Downloads is not built yet" note="The Usenet and torrent queue." />
    </Screen>
  )
}
