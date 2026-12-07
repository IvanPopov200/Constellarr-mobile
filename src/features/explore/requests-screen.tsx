import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { listRequests } from '@/api/requests'
import { requesterName, requestGroup, requestGroups, requestState, type RequestGroup } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { Segmented } from '@/ui/segmented'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

const labels: Record<RequestGroup, string> = { review: 'Review', approved: 'Approved', available: 'Available', declined: 'Declined' }

// The administrator's view of every request, newest first, grouped by state. Without requests.approve the server
// returns only the caller's own requests, so the same list shows those.
export function RequestsScreen() {
  const client = useApi()
  const { user, can } = useSession()
  const canApprove = can('requests.approve')
  const [group, setGroup] = useState<RequestGroup>('review')
  const requests = useQuery({ queryKey: ['requests', 'list'], queryFn: ({ signal }) => listRequests(client, { limit: 200 }, signal), refetchInterval: usePollInterval(30_000) })
  const counts = requests.data?.requests.reduce<Partial<Record<RequestGroup, number>>>((total, request) => {
    const key = requestGroup(request.status)
    return { ...total, [key]: (total[key] ?? 0) + 1 }
  }, {})
  return (
    <Screen onRefresh={requests.refetch}>
      <Segmented options={requestGroups.map((value) => ({ value, label: labels[value], count: counts?.[value] ?? 0 }))} value={group} onChange={setGroup} />
      <QueryView
        query={requests}
        empty={{ when: (data) => !data.requests.some((request) => requestGroup(request.status) === group), title: group === 'review' ? 'Nothing to review' : `No ${labels[group].toLowerCase()} requests`, note: group === 'review' ? 'New requests appear here as people ask for titles.' : undefined }}>
        {(data) => (
          <List>
            {data.requests
              .filter((request) => requestGroup(request.status) === group)
              .map((request) => (
                <ListRow
                  key={request.id}
                  title={request.year ? `${request.title} (${request.year})` : request.title}
                  subtitle={
                    <View style={styles.subtitle}>
                      <StatusLabel status={requestState(request, canApprove)} />
                      <Text variant="label" tone="faintForeground" numberOfLines={1} style={styles.who}>
                        {`${requesterName(request, user?.id)} · ${formatRelative(request.createdAt)}`}
                      </Text>
                    </View>
                  }
                  leading={<Poster src={request.poster} title={request.title} kind={request.mediaType} width={40} />}
                  href={routes.request(request.id)}
                  chevron
                />
              ))}
          </List>
        )}
      </QueryView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  subtitle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  who: { flexShrink: 1 },
})
