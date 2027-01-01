import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'

import { errorIndexerFailures, type Release, type SearchResults } from '@/api/movies'
import type { MusicRelease } from '@/api/music'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { List, ListRow } from '@/ui/list'
import { ErrorState } from '@/ui/query-view'
import { SearchInput } from '@/ui/search-input'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

import { canGrab, grabMessage, indexerWarning, releaseFacts } from './library-model'
import { releaseDetail } from './music'
import { useErasesFiles } from './queries'

type Candidate = Release | MusicRelease
type Props<T extends Candidate> = {
  root: 'movies' | 'tv' | 'music'
  search: () => Promise<SearchResults<T>>
  grab: (release: T) => Promise<unknown>
  hasFiles: boolean
}

const batch = 20
const facts = (release: Candidate) => ('album' in release ? releaseDetail(release) : releaseFacts(release))

// Searches the indexers as it opens, which only a person asking for a release does. The server checks the chosen ID again
// before starting the download.
export function ReleaseSearch<T extends Candidate>({ root, search, grab, hasFiles }: Props<T>) {
  const queries = useQueryClient()
  const erases = useErasesFiles()
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(batch)
  const [choosing, setChoosing] = useState(false)
  const download = useMutation({ mutationFn: grab })
  const results = useMutation({
    mutationFn: search,
    onMutate: () => {
      download.reset()
      setLimit(batch)
      setFilter('')
    },
  })
  const mutate = results.mutate
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    mutate()
  }, [mutate])

  const releases = results.data?.releases
  const warning = indexerWarning(results.data?.failures ?? errorIndexerFailures(results.error))
  const term = filter.trim().toLowerCase()
  const matching = term ? releases?.filter((item) => `${item.title} ${facts(item)}`.toLowerCase().includes(term)) : releases

  const start = () => results.mutate()
  const choose = async (release: T) => {
    if (choosing || !canGrab(release)) return
    setChoosing(true)
    const done = await confirm({
      title: release.decision.allowed ? 'Download this release?' : 'Download anyway?',
      message: grabMessage(release, hasFiles, erases),
      confirmLabel: release.decision.allowed ? 'Download' : 'Download anyway',
      destructive: false,
      action: () => download.mutateAsync(release),
    })
    setChoosing(false)
    if (done) {
      results.reset()
      for (const key of [root, 'downloads', 'torrents', 'requests'] as const) void queries.invalidateQueries({ queryKey: [key] })
    }
  }

  return (
    <View style={{ gap: space.md }}>
      {results.isPending && <SkeletonRows rows={3} label="Searching your indexers" />}
      {download.isSuccess && (
        <Callout tone="success" title="Download queued">
          {download.variables.title}
        </Callout>
      )}
      {results.error && <ErrorState error={results.error} onRetry={start} />}
      {warning && <Callout tone="warning">{warning}</Callout>}
      {releases?.length === 0 && <EmptyState title="No releases found" note={warning ? 'The indexers that answered had nothing for this search.' : 'The indexers had nothing for this search.'} />}
      {releases && releases.length > 0 && (
        <>
          {releases.length > 5 && (
            <SearchInput
              value={filter}
              onChangeText={(text) => {
                setFilter(text)
                setLimit(batch)
              }}
              placeholder="Filter releases"
            />
          )}
          {matching?.length === 0 && <EmptyState title="No matching releases" note="Try another quality, source or name." />}
          <List>
            {matching?.slice(0, limit).map((release) => (
              <ListRow
                key={release.id}
                wrap
                title={release.title}
                disabled={choosing || !canGrab(release)}
                onPress={() => choose(release)}
                subtitle={
                  <View style={{ gap: 2 }}>
                    <Text variant="label" tone="mutedForeground">
                      {facts(release)}
                    </Text>
                    {!release.decision.allowed && (
                      <Text variant="label" tone="faintForeground">
                        {canGrab(release) ? 'Override required' : 'Unavailable'} · {release.decision.reasons?.join(', ') || 'Does not meet the quality profile'}
                      </Text>
                    )}
                  </View>
                }
              />
            ))}
          </List>
          {matching && matching.length > limit && <Button label={`Show more (${matching.length - limit} left)`} variant="outline" onPress={() => setLimit(limit + batch)} />}
        </>
      )}
      {!results.isPending && !results.error && <Button label="Search again" size="sm" variant="outline" disabled={choosing} onPress={start} />}
    </View>
  )
}
