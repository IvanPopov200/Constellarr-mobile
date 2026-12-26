import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { commentOnRequest, declineRequest, getRequest, type MediaRequest } from '@/api/requests'
import { useApproval } from '@/features/activity/decide'
import { decisionLabel, decisions, eventLabels, requestLibraryHref } from '@/features/activity/requests'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { requesterName, requestState, seasonScope } from '@/ui/request-status'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

// A failed approval can save choices. Always reload and confirm again before retrying.
function Decision({ request, startDeclining, reload }: { request: MediaRequest; startDeclining: boolean; reload?: { retry: () => void; retrying: boolean } }) {
  const client = useApi()
  const queries = useQueryClient()
  const { approve, pending, mayChoose } = useApproval()
  const chooseRelease = mayChoose(request)
  const savedManual = !!request.delivery.approval?.manual
  const [declining, setDeclining] = useState(startDeclining)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const held = busy || pending !== undefined || !!reload
  const declineAction = useMutation({ mutationFn: () => declineRequest(client, request.id, reason) })
  const decline = async () => {
    setBusy(true)
    await confirm({
      title: `Decline ${request.title}?`,
      message: `${requesterName(request)} will see it was declined: “${reason.trim()}”`,
      confirmLabel: 'Decline',
      destructive: true,
      action: async () => {
        await declineAction.mutateAsync()
        await queries.invalidateQueries({ queryKey: ['requests'] })
      },
    })
    setBusy(false)
  }
  return (
    <View style={styles.block}>
      {reload ? (
        <Callout tone="warning" action={<Button label="Reload" variant="outline" busy={reload.retrying} onPress={reload.retry} />}>
          Approve and Decline wait until the request loads again.
        </Callout>
      ) : null}
      <Button label={savedManual && chooseRelease ? 'Approve and choose release' : 'Approve'} busy={pending !== undefined} disabled={held} onPress={() => void approve(request)} />
      {chooseRelease && !savedManual && request.status === 'pending' && (
        <Button label="Approve and choose release" variant="outline" disabled={held} onPress={() => void approve(request, true)} />
      )}
      {decisions(request.status).decline &&
        (declining ? (
          <>
            <TextField label="Reason for declining" value={reason} onChangeText={setReason} autoCapitalize="sentences" autoCorrect autoFocus maxLength={500} />
            <Button label="Decline request" variant="outline" busy={busy} disabled={!reason.trim() || held} onPress={() => void decline()} />
          </>
        ) : (
          <Button label="Decline" variant="outline" disabled={held} onPress={() => setDeclining(true)} />
        ))}
    </View>
  )
}

function Comments({ request, comments }: { request: MediaRequest; comments: { id: number; userId: string; userName: string; body: string; createdAt: string }[] }) {
  const client = useApi()
  const queries = useQueryClient()
  const { user, can } = useSession()
  const [body, setBody] = useState('')
  // A mutation, so a 401 or 403 makes the session check the account again and the composer goes with the permission.
  const post = useMutation({
    mutationFn: () => commentOnRequest(client, request.id, body),
    onSuccess: () => {
      setBody('')
      return queries.invalidateQueries({ queryKey: ['requests', 'detail', request.id] })
    },
  })
  if (comments.length === 0 && !can('requests.write')) return null
  return (
    <View style={styles.block}>
      <SectionHeader title="Comments" />
      {comments.length > 0 && (
        <List>
          {comments.map((comment) => (
            <ListRow key={comment.id} title={comment.body} subtitle={`${requesterName(comment, user?.id)} · ${formatRelative(comment.createdAt)}`} wrap />
          ))}
        </List>
      )}
      {can('requests.write') && (
        <>
          <TextField label="Add a comment" value={body} onChangeText={setBody} autoCapitalize="sentences" autoCorrect multiline maxLength={1000} error={post.error ? describeError(post.error).note : undefined} />
          <Button label="Send" variant="outline" busy={post.isPending} disabled={!body.trim()} onPress={() => post.mutate()} />
        </>
      )}
    </View>
  )
}

export function RequestScreen() {
  const { id, decline } = useLocalSearchParams<{ id: string; decline?: string }>()
  const client = useApi()
  const router = useRouter()
  const { user, can } = useSession()
  const detail = useQuery({ queryKey: ['requests', 'detail', id], queryFn: ({ signal }) => getRequest(client, id, signal), refetchInterval: usePollInterval(15_000) })
  return (
    <Screen onRefresh={detail.refetch}>
      <Stack.Screen options={{ title: detail.data?.request.title ?? 'Request', headerLargeTitle: false }} />
      <QueryView query={detail}>
        {({ request, comments, events, canApprove }) => {
          const state = requestState(request, canApprove)
          const library = can('library.read') && requestLibraryHref(request)
          const expand = can('library.read') && can('requests.write') && user?.id === request.userId &&
            request.mediaType === 'tv' && !!request.seasons?.length && ['pending', 'approved', 'available'].includes(request.status)
          return (
            <>
              <View style={styles.heading}>
                <Poster src={request.poster} title={request.title} kind={request.mediaType} width={96} />
                <View style={styles.headingText}>
                  <Text variant="mediaTitle" numberOfLines={3}>
                    {request.title}
                  </Text>
                  <Text variant="label" tone="mutedForeground">
                    {[request.year || null, request.mediaType === 'movie' ? 'Movie' : request.mediaType === 'tv' ? 'Series' : 'Album'].filter(Boolean).join(' · ')}
                  </Text>
                  <StatusLabel status={state} wrap />
                </View>
              </View>
              {request.mediaType === 'tv' && <Text variant="section">{seasonScope(request.seasons)}</Text>}
              {!!request.delivery.total && <Text tone="mutedForeground">{request.delivery.done ?? 0} of {request.delivery.total} episodes available</Text>}
              {state.detail ? <Text tone="mutedForeground">{state.detail}</Text> : null}
              <List>
                <ListRow title="Requested by" subtitle={`${requesterName(request, user?.id)} · ${formatRelative(request.createdAt)}`} />
                {request.message ? <ListRow title="Message" subtitle={request.message} wrap /> : null}
                {request.decidedAt ? (
                  <ListRow
                    title={decisionLabel(request.status)}
                    subtitle={`${requesterName({ userId: request.decidedBy, userName: request.decidedByName }, user?.id)} · ${formatRelative(request.decidedAt)}`}
                  />
                ) : null}
              </List>
              {library ? <Button label="Open in library" variant="outline" onPress={() => router.push(library)} /> : null}
              {expand && <Button label="Request more seasons" variant="outline" onPress={() => router.push(routes.exploreTitle('tv', request.providerId))} />}
              {canApprove && can('requests.approve') && decisions(request.status).approve ? <Decision key={request.status} request={request} startDeclining={decline === '1'} reload={detail.isError ? { retry: () => void detail.refetch(), retrying: detail.isFetching } : undefined} /> : null}
              <Comments request={request} comments={comments} />
              {events.length > 0 && (
                <View style={styles.block}>
                  <SectionHeader title="History" />
                  <List>
                    {events.map((event) => (
                      <ListRow key={event.id} title={eventLabels[event.action] ?? event.action}
                        subtitle={[event.actor ? requesterName({ userId: event.actor, userName: event.actorName }, user?.id) : null, formatRelative(event.createdAt), event.message].filter(Boolean).join(' · ')} wrap />
                    ))}
                  </List>
                </View>
              )}
            </>
          )
        }}
      </QueryView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-end' },
  headingText: { flex: 1, gap: space.xs },
  block: { gap: space.md },
})
