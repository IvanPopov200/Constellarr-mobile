import { useMutation, useQueryClient } from '@tanstack/react-query'
import { View } from 'react-native'

import { errorIndexerFailures, type AutoSearchResult, type Release, type SearchResults } from '@/api/movies'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { List, ListRow } from '@/ui/list'
import { ErrorState } from '@/ui/query-view'
import { Text } from '@/ui/text'

import { canGrab, describeAutoSearch, grabMessage, indexerWarning, isConflict, releaseFacts, sentence, type AutoSearchFeedback } from './library-model'

type Automatic = { title: string; message: string; primary?: boolean; run: () => Promise<AutoSearchResult> }

type Props = {
  label: string
  root: 'movies' | 'tv'
  search: () => Promise<SearchResults<Release>>
  grab: (release: Release) => Promise<unknown>
  automatic: Automatic
}

export function AutoSearchOutcome({ feedback, error, onRetry }: { feedback?: AutoSearchFeedback; error?: unknown; onRetry: () => void }) {
  if (error) {
    const errorWarning = indexerWarning(errorIndexerFailures(error))
    if (isConflict(error)) {
      return (
        <>
          <Callout tone="warning" title="Cannot search right now">
            {sentence(error.message)}
          </Callout>
          {errorWarning && <Callout tone="warning">{errorWarning}</Callout>}
        </>
      )
    }
    return (
      <>
        <ErrorState error={error} onRetry={onRetry} />
        {errorWarning && <Callout tone="warning">{errorWarning}</Callout>}
      </>
    )
  }
  if (!feedback) return null
  return (
    <>
      <Callout tone={feedback.tone} title={feedback.title}>
        {feedback.message}
      </Callout>
      {feedback.warning && <Callout tone="warning">{feedback.warning}</Callout>}
    </>
  )
}

// Searches indexers when asked, never in the background: automatic search confirms and grabs in one request, manual lets the person pick.
export function ReleaseSearch({ label, root, search, grab, automatic }: Props) {
  const queries = useQueryClient()
  const settleDownload = () =>
    Promise.all([
      queries.invalidateQueries({ queryKey: [root] }),
      queries.invalidateQueries({ queryKey: ['downloads'] }),
      queries.invalidateQueries({ queryKey: ['torrents'] }),
    ])
  const results = useMutation({ mutationFn: search })
  const auto = useMutation({
    mutationFn: automatic.run,
    onSuccess: (data) => {
      if (data.grabbed > 0) void settleDownload()
    },
    onError: (error) => {
      if (isConflict(error)) void settleDownload()
    },
  })
  const releases = results.data?.releases
  const warning = results.data && indexerWarning(results.data.failures)
  const feedback = auto.data ? describeAutoSearch(auto.data) : undefined

  const startAutomatic = () => {
    void confirm({
      title: automatic.title,
      message: automatic.message,
      confirmLabel: 'Search and download',
      destructive: false,
      action: async () => {
        results.reset()
        auto.mutate()
      },
    })
  }

  const startManual = () => {
    auto.reset()
    results.mutate()
  }

  const choose = (release: Release) =>
    confirm({
      title: release.decision.allowed ? 'Download this release?' : 'Download anyway?',
      message: grabMessage(release),
      confirmLabel: release.decision.allowed ? 'Download' : 'Download anyway',
      destructive: false,
      action: async () => {
        await grab(release)
        results.reset()
        await settleDownload()
      },
    })

  return (
    <View style={{ gap: space.md }}>
      <Button label="Search automatically" variant={automatic.primary ? 'primary' : 'outline'} busy={auto.isPending} disabled={results.isPending} onPress={startAutomatic} />
      <Button label={results.data ? 'Search again' : label} variant="outline" busy={results.isPending} disabled={auto.isPending} onPress={startManual} />
      <AutoSearchOutcome feedback={feedback} error={auto.error} onRetry={startAutomatic} />
      {results.error && (
        <>
          <ErrorState error={results.error} onRetry={startManual} />
          {indexerWarning(errorIndexerFailures(results.error)) && <Callout tone="warning">{indexerWarning(errorIndexerFailures(results.error))}</Callout>}
        </>
      )}
      {warning && <Callout tone="warning">{warning}</Callout>}
      {releases?.length === 0 && <EmptyState title="No releases found" note={warning ? 'The indexers that answered had nothing for this search.' : 'The indexers had nothing for this search.'} />}
      {releases && releases.length > 0 && (
        <List>
          {releases.slice(0, 40).map((release) => (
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
