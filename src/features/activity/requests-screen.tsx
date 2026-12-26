import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { listRequests } from '@/api/requests'
import { requestGroups, type RequestGroup } from '@/features/activity/requests'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { ChipRow } from '@/ui/cinematic'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { requesterName, requestState, seasonScope } from '@/ui/request-status'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

const labels: Record<RequestGroup, string> = { all: 'All', review: 'Review', approved: 'Approved', available: 'Available', declined: 'Declined & cancelled' }
const pageSize = 40

export function RequestsScreen() {
  const { user, can } = useSession()
  const client = useApi()
  const canApprove = can('requests.approve')
  const [group, setGroup] = useState<RequestGroup>(canApprove ? 'review' : 'all')
  const requests = useInfiniteQuery({
    queryKey: ['requests', 'list', group],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => listRequests(client, {
      status: group === 'all' ? undefined : requestGroups[group],
      limit: pageSize + 1,
      offset: pageParam,
    }, signal),
    getNextPageParam: (last, pages) => last.requests.length > pageSize ? pages.length * pageSize : undefined,
    refetchInterval: usePollInterval(30_000),
  })
  return (
    <Screen onRefresh={requests.refetch}>
      <ChipRow
        options={(Object.keys(requestGroups) as RequestGroup[]).map((value) => ({ value, label: value === 'review' && !canApprove ? 'Pending' : labels[value] }))}
        value={group}
        onChange={setGroup}
      />
      <QueryView
        query={requests}
        empty={{
          when: (data) => data.pages[0].requests.length === 0,
          title: group === 'review' && canApprove ? 'Nothing to review' : group === 'all' ? 'No requests yet' : 'No matching requests',
          note: group === 'all' ? 'Request a title from Explore to follow it here.' : undefined,
        }}>
        {({ pages }) => {
          // A new request between taps can move the last item to the start of the next page.
          const items = new Map(pages.flatMap((page) => page.requests.slice(0, pageSize)).map((item) => [item.id, item]))
          return (
            <>
              <List>
                {Array.from(items.values(), (request) => (
                  <ListRow
                    key={request.id}
                    title={request.year ? `${request.title} (${request.year})` : request.title}
                    subtitle={
                      <View style={styles.subtitle}>
                        <StatusLabel status={requestState(request, canApprove)} />
                        <Text variant="label" tone="faintForeground" numberOfLines={2}>
                          {[request.mediaType === 'tv' && seasonScope(request.seasons), requesterName(request, user?.id), formatRelative(request.createdAt)].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                    }
                    leading={<Poster src={request.poster} title={request.title} kind={request.mediaType} width={44} />}
                    href={routes.request(request.id)}
                    chevron
                  />
                ))}
              </List>
              {requests.hasNextPage && (
                <Button label={requests.isFetchNextPageError ? 'Try loading more again' : 'Load more'} variant="outline" busy={requests.isFetchingNextPage} disabled={requests.isFetching} onPress={() => requests.fetchNextPage()} />
              )}
            </>
          )
        }}
      </QueryView>
    </Screen>
  )
}

const styles = StyleSheet.create({ subtitle: { gap: space.xs } })
