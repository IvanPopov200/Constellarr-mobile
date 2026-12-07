import { useMutation, useQueryClient } from '@tanstack/react-query'
import { View } from 'react-native'

import type { Release } from '@/api/movies'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { List, ListRow } from '@/ui/list'
import { ErrorState } from '@/ui/query-view'
import { Text } from '@/ui/text'

import { canGrab, grabMessage, releaseFacts } from './library-model'

type Props = { label: string; root: 'movies' | 'tv'; search: () => Promise<Release[]>; grab: (release: Release) => Promise<unknown> }

// Searches indexers when asked, never in the background, and downloads the release the person picks after confirming it.
// One-tap automatic search waits on the server (Constellarr-backlog#33).
export function ReleaseSearch({ label, root, search, grab }: Props) {
  const queries = useQueryClient()
  const results = useMutation({ mutationFn: search })

  const choose = (release: Release) =>
    confirm({
      title: release.decision.allowed ? 'Download this release?' : 'Download anyway?',
      message: grabMessage(release),
      confirmLabel: release.decision.allowed ? 'Download' : 'Download anyway',
      destructive: false,
      action: async () => {
        await grab(release)
        results.reset()
        await queries.invalidateQueries({ queryKey: [root] })
      },
    })

  return (
    <View style={{ gap: space.md }}>
      <Button label={results.data ? 'Search again' : label} variant="outline" busy={results.isPending} onPress={() => results.mutate()} />
      {results.error && <ErrorState error={results.error} onRetry={() => results.mutate()} />}
      {results.data?.length === 0 && <EmptyState title="No releases found" note="The indexers had nothing for this search." />}
      {results.data && results.data.length > 0 && (
        <List>
          {results.data.slice(0, 40).map((release) => (
            <ListRow
              key={release.id}
              wrap
              title={release.title}
              disabled={!canGrab(release)}
              onPress={() => choose(release)}
              subtitle={
                <View style={{ gap: 2 }}>
                  <Text variant="label" tone="mutedForeground">
                    {releaseFacts(release)}
                  </Text>
                  {!release.decision.allowed && (
                    <Text variant="label" tone="faintForeground">
                      {(release.decision.reasons ?? []).join('; ') || 'Does not meet the quality profile'}
                    </Text>
                  )}
                </View>
              }
            />
          ))}
        </List>
      )}
    </View>
  )
}
