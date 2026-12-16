import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { View } from 'react-native'

import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { SkeletonRows } from '@/ui/skeleton'

// A failure with what to do next; retry only when trying again can help.
export function ErrorState({ error, onRetry, retrying = false }: { error: unknown; onRetry?: () => void; retrying?: boolean }) {
  const problem = describeError(error)
  return <EmptyState title={problem.title} note={problem.note} action={problem.retry && onRetry ? <Button label="Try again" variant="outline" busy={retrying} onPress={onRetry} /> : undefined} />
}

type Empty<T> = { when: (data: T) => boolean; title: string; note?: string; action?: ReactNode }

// Every state a screen owes its reader from one query: a skeleton while loading, the failure with a way forward
// (offline, forbidden, gone, or broken), the one-line empty state, then the data. A failed refresh keeps the data
// on screen under a note instead of replacing it. Signed out never reaches here: the session gate handles it.
export function QueryView<T>({ query, loading = <SkeletonRows />, empty, children }: { query: Pick<UseQueryResult<T>, 'data' | 'isError' | 'isFetching' | 'error'> & { refetch: () => Promise<unknown> }; loading?: ReactNode; empty?: Empty<T>; children: (data: T) => ReactNode }) {
  if (query.data === undefined) {
    if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
    return loading
  }
  const stale = query.isError && <Callout tone="warning" title={describeError(query.error).title}>Showing what was loaded before.</Callout>
  if (empty?.when(query.data)) {
    return (
      <View style={{ gap: space.lg }}>
        {stale}
        <EmptyState title={empty.title} note={empty.note} action={empty.action} />
      </View>
    )
  }
  return (
    <>
      {stale}
      {children(query.data)}
    </>
  )
}
