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
import { Text } from '@/ui/text'

import { canGrab, grabMessage, indexerWarning, releaseFacts } from './library-model'
import { releaseDetail } from './music'

type Candidate = Release | MusicRelease
type Props<T extends Candidate> = {
  label: string
  root: 'movies' | 'tv' | 'music'
  search: () => Promise<SearchResults<T>>
  grab: (release: T) => Promise<unknown>
  hasFiles: boolean
  variant?: 'primary' | 'outline'
  autoSearch?: boolean
}

const batch = 20
const facts = (release: Candidate) => 'album' in release ? releaseDetail(release) : releaseFacts(release)

// Contact indexers only on request (or when opened directly from a "Choose another release" link).
// The server checks the chosen ID again before starting the download.
export function ReleaseSearch<T extends Candidate>({ label, root, search, grab, hasFiles, variant = 'outline', autoSearch = false }: Props<T>) {
  const queries = useQueryClient()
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
  const autoRan = useRef(false)
  useEffect(() => {
    if (!autoSearch || autoRan.current) return
    autoRan.current = true
    mutate()
  }, [autoSearch, mutate])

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
      message: grabMessage(release, hasFiles),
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
      <Button label={releases ? 'Search again' : label} variant={releases ? 'outline' : variant} busy={results.isPending} disabled={choosing} onPress={start} />
      {download.isSuccess && <Callout tone="success" title="Download queued">{download.variables.title}</Callout>}
      {results.error && <ErrorState error={results.error} onRetry={start} />}
      {warning && <Callout tone="warning">{warning}</Callout>}
      {releases?.length === 0 && <EmptyState title="No releases found" note={warning ? 'The indexers that answered had nothing for this search.' : 'The indexers had nothing for this search.'} />}
      {releases && releases.length > 0 && (
        <>
          <Button label="Close results" size="sm" variant="glass" disabled={choosing} onPress={() => results.reset()} />
          {releases.length > 5 && <SearchInput value={filter} onChangeText={(text) => { setFilter(text); setLimit(batch) }} placeholder="Filter releases" />}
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
                    <Text variant="label" tone="mutedForeground">{facts(release)}</Text>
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
    </View>
  )
}
