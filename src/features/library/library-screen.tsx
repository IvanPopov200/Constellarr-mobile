import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function LibraryScreen() {
  return (
    <Screen>
      <EmptyState title="Library is not built yet" note="Movies, TV, and music in your library." />
    </Screen>
  )
}
