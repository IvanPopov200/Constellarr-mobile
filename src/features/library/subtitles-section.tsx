import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { downloadSubtitle, finished, searchSubtitles, type SubtitleResult, type VideoKind } from '@/api/subtitles'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { ErrorState, QueryView } from '@/ui/query-view'
import { SkeletonRows } from '@/ui/skeleton'
import { StatusLabel, statuses } from '@/ui/status'

import { fileName, subtitleLabel } from './library-model'
import { useSubtitleJob, useSubtitles } from './queries'
import { Section } from './title-parts'

// Subtitle files beside the video and the languages its profile still wants; searching and downloading need subtitles.write.
export function SubtitlesSection({ kind, id }: { kind: VideoKind; id: string }) {
  const api = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const detail = useSubtitles(kind, id)
  const search = useMutation({ mutationFn: () => searchSubtitles(api, kind, id) })
  // The server queues the download; the job says later whether the provider delivered.
  const [jobId, setJobId] = useState<string>()
  const job = useSubtitleJob(jobId).data
  const done = job?.status === 'done'
  // One download at a time, so a second cannot hide how the first ended or race it for the same file name.
  const downloading = Boolean(jobId) && !(job && finished(job))
  useEffect(() => {
    if (done) void queries.invalidateQueries({ queryKey: ['subtitles', 'detail', kind, id] })
  }, [done, queries, kind, id])
  if (!can('subtitles.read')) return null

  const choose = (result: SubtitleResult) => {
    const existing = detail.data?.sidecars.find((sidecar) => sidecar.language.toLowerCase() === result.language.toLowerCase() && sidecar.forced === result.forced && sidecar.hi === result.hi)
    // The list may be missing or out of date, so a replacement is always disclosed.
    const replaces = existing
      ? ` ${fileName(existing.path)} is already there; a new file with the same name replaces it, and the old one moves to the .recycle folder inside the library folder.`
      : ' If a file for this language is already there, the new one replaces it, and the old one moves to the .recycle folder inside the library folder.'
    return confirm({
      title: 'Download these subtitles?',
      message: `${subtitleLabel(result)} subtitles from ${result.providerName} (${result.release || result.fileName}) will be saved next to the video file.${replaces}`,
      confirmLabel: 'Download',
      destructive: false,
      action: async () => {
        setJobId((await downloadSubtitle(api, kind, id, result)).id)
        search.reset()
      },
    })
  }

  return (
    <Section title="Subtitles">
      <QueryView
        query={detail}
        loading={<SkeletonRows rows={2} label="Loading subtitles" />}
        empty={{ when: (data) => data.sidecars.length === 0 && !data.wanted.some((row) => row.status === 'wanted'), title: 'No subtitle files', note: 'None are saved beside the video and none are wanted.' }}>
        {(data) => (
          <List>
            {data.sidecars.map((sidecar) => (
              <ListRow key={sidecar.path} title={subtitleLabel(sidecar)} subtitle={[sidecar.format.toUpperCase(), sidecar.source].filter(Boolean).join(' · ')} />
            ))}
            {data.wanted
              .filter((row) => row.status === 'wanted')
              .map((row) => (
                <ListRow
                  key={`${row.language}:${row.forced}:${row.hi}`}
                  wrap
                  title={subtitleLabel(row)}
                  subtitle={row.error || (row.nextAttemptAt ? `Next search ${formatRelative(row.nextAttemptAt)}` : undefined)}
                  trailing={<StatusLabel status={statuses.missing} />}
                />
              ))}
          </List>
        )}
      </QueryView>
      {can('subtitles.write') && (
        <View style={{ gap: space.md }}>
          <Button label={search.data ? 'Search again' : 'Search for subtitles'} variant="outline" busy={search.isPending} disabled={downloading} onPress={() => search.mutate()} />
          {job && !done && (
            <Callout tone={job.status === 'failed' ? 'danger' : job.status === 'cancelled' ? 'warning' : 'info'} title={job.status === 'failed' ? 'The subtitles were not downloaded' : undefined}>
              {job.status === 'failed' ? job.error || 'The provider did not deliver them.' : job.status === 'cancelled' ? 'The subtitle download was cancelled.' : 'Downloading the subtitles…'}
            </Callout>
          )}
          {search.error && <ErrorState error={search.error} onRetry={() => search.mutate()} />}
          {search.data?.warnings.map((warning) => (
            <Callout key={warning} tone="warning">
              {warning}
            </Callout>
          ))}
          {search.data?.results.length === 0 && <EmptyState title="No subtitles found" note="The providers had nothing for the wanted languages." />}
          {search.data && search.data.results.length > 0 && (
            <List>
              {search.data.results.slice(0, 30).map((result) => (
                <ListRow
                  key={`${result.providerId}:${result.fileId}`}
                  wrap
                  title={`${subtitleLabel(result)} · ${result.providerName}`}
                  subtitle={[result.release || result.fileName, `${result.downloads.toLocaleString()} downloads`].filter(Boolean).join(' · ')}
                  onPress={() => choose(result)}
                />
              ))}
            </List>
          )}
        </View>
      )}
    </Section>
  )
}
