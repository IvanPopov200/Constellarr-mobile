import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

// Renders the Engine from '@/player'; this screen owns the controls, orientation, and progress reporting.
export function PlayerScreen() {
  return (
    <Screen>
      <EmptyState title="The player is not built yet" />
    </Screen>
  )
}
