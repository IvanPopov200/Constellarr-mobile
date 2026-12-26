import { View } from 'react-native'

import type { SubtitleJob, VideoKind } from '@/api/subtitles'
import { useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Callout } from '@/ui/callout'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { QueryView } from '@/ui/query-view'
import { SkeletonRows } from '@/ui/skeleton'
import { StatusLabel, statuses } from '@/ui/status'

import { sentence, subtitleLabel } from './library-model'
import { useSubtitleJobs, useSubtitles } from './queries'

const jobs: Record<string, string> = { sync: 'Subtitle timing', download: 'Subtitle download', translate: 'Translation', extract: 'Extraction' }

function JobRow({ job }: { job: SubtitleJob }) {
  const title = [jobs[job.kind] ?? sentence(job.kind), job.language?.toUpperCase()].filter(Boolean).join(' · ')
  const live = job.status === 'running' || job.status === 'queued'
  const state = job.status === 'running' ? `Running ${job.progress}%` : sentence(job.status)
  return <ListRow title={title} subtitle={[state, job.error || job.detail, !live && formatRelative(job.updatedAt)].filter(Boolean).join(' · ')} wrap />
}

export function SubtitleList({ kind, id }: { kind: VideoKind; id: string }) {
  const { can } = useSession()
  const detail = useSubtitles(kind, id)
  const activity = useSubtitleJobs(kind, id)
  if (!can('subtitles.read')) return null
  return (
    <View style={{ gap: space.md }}>
      <QueryView
        query={detail}
        loading={<SkeletonRows rows={2} label="Loading subtitles" />}
        empty={{ when: (data) => data.sidecars.length === 0 && !data.wanted.some((row) => row.status === 'wanted') && !data.outputs.length && !data.history.length, title: 'No subtitle files', note: 'None are saved beside the video and none are wanted.' }}>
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
            {data.outputs
              .filter((output) => output.status === 'pending')
              .map((output) => (
                <ListRow key={output.id} title={`${output.language.toUpperCase()} · Awaiting review`} subtitle="Review this subtitle in the main app." wrap />
              ))}
            {data.history.slice(0, 3).map((event) => (
              <ListRow key={event.id} title={[sentence(event.action.replaceAll('-', ' ')), event.language.toUpperCase()].filter(Boolean).join(' · ')} subtitle={[event.message, formatRelative(event.createdAt)].filter(Boolean).join(' · ')} wrap />
            ))}
          </List>
        )}
      </QueryView>
      {activity.isError && <Callout tone="warning">Subtitle activity could not be loaded.</Callout>}
      {!!activity.data?.length && (
        <List>
          {activity.data.slice(0, 5).map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </List>
      )}
    </View>
  )
}
