import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import type { AddChoice } from '@/api/discovery'
import { approveRequest, commentOnRequest, declineRequest, getRequest, type MediaRequest } from '@/api/requests'
import { AddChoices, chosenPlaces, useAddOptions } from '@/features/explore/add-choices'
import { approvePayload, defaultChoice, describeAdd, requesterName, requestState } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { confirm } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

// Approve with the title page's choices, or decline with a reason the requester will read.
function Decision({ request }: { request: MediaRequest & { mediaType: 'movie' | 'tv' } }) {
  const client = useApi()
  const queries = useQueryClient()
  const options = useAddOptions(request.mediaType)
  const [choice, setChoice] = useState<AddChoice>(() => defaultChoice(request.mediaType))
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const decide = async (title: string, message: string, label: string, destructive: boolean, act: () => Promise<unknown>) => {
    setBusy(true)
    await confirm({ title, message, confirmLabel: label, destructive, action: act })
    setBusy(false)
  }
  const done = () => queries.invalidateQueries({ queryKey: ['requests'] })
  const approved = { ...choice, search: true }
  return (
    <View style={styles.block}>
      <AddChoices choice={choice} onChange={setChoice} options={options} />
      <Button
        label="Approve"
        busy={busy && !declining}
        disabled={busy}
        onPress={() =>
          decide(`Approve ${request.title}?`, describeAdd(request.title, approved, chosenPlaces(approved, options)), 'Approve', false, async () => {
            await approveRequest(client, request.id, approvePayload(choice))
            await done()
          })
        }
      />
      {declining ? (
        <>
          <TextField label="Reason for declining" value={reason} onChangeText={setReason} autoCapitalize="sentences" autoCorrect autoFocus maxLength={500} />
          <Button
            label="Decline request"
            variant="outline"
            busy={busy && declining}
            disabled={!reason.trim() || busy}
            onPress={() =>
              decide(`Decline ${request.title}?`, `${requesterName(request)} will see it was declined: “${reason.trim()}”`, 'Decline', true, async () => {
                await declineRequest(client, request.id, reason)
                await done()
              })
            }
          />
        </>
      ) : (
        <Button label="Decline" variant="outline" disabled={busy} onPress={() => setDeclining(true)} />
      )}
    </View>
  )
}

function Comments({ request, comments }: { request: MediaRequest; comments: { id: number; userId: string; userName: string; body: string; createdAt: string }[] }) {
  const client = useApi()
  const queries = useQueryClient()
  const { user, can } = useSession()
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const send = async () => {
    setSending(true)
    setError(undefined)
    try {
      await commentOnRequest(client, request.id, body)
      setBody('')
      await queries.invalidateQueries({ queryKey: ['requests', 'detail', request.id] })
    } catch (failure) {
      setError(describeError(failure).note)
    }
    setSending(false)
  }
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
          <TextField label="Add a comment" value={body} onChangeText={setBody} autoCapitalize="sentences" autoCorrect multiline maxLength={1000} error={error} />
          <Button label="Send" variant="outline" busy={sending} disabled={!body.trim()} onPress={send} />
        </>
      )}
    </View>
  )
}

export function RequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const client = useApi()
  const router = useRouter()
  const { user } = useSession()
  const detail = useQuery({ queryKey: ['requests', 'detail', id], queryFn: ({ signal }) => getRequest(client, id, signal), refetchInterval: usePollInterval(15_000) })
  return (
    <Screen onRefresh={detail.refetch}>
      <Stack.Screen options={{ title: detail.data?.request.title ?? 'Request', headerLargeTitle: false }} />
      <QueryView query={detail}>
        {({ request, comments, canApprove }) => {
          const state = requestState(request, canApprove)
          const media = request.mediaType === 'movie' || request.mediaType === 'tv' ? (request as MediaRequest & { mediaType: 'movie' | 'tv' }) : null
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
              {state.detail ? <Text tone="mutedForeground">{state.detail}</Text> : null}
              <List>
                <ListRow title="Requested by" subtitle={`${requesterName(request, user?.id)} · ${formatRelative(request.createdAt)}`} />
                {request.message ? <ListRow title="Message" subtitle={request.message} wrap /> : null}
                {request.decidedAt ? <ListRow title={request.status === 'rejected' ? 'Declined by' : 'Approved by'} subtitle={`${requesterName({ userId: request.decidedBy, userName: request.decidedByName }, user?.id)} · ${formatRelative(request.decidedAt)}`} /> : null}
              </List>
              {media && request.libraryId ? <Button label="Open in library" variant="outline" onPress={() => router.push(media.mediaType === 'movie' ? routes.movie(request.libraryId) : routes.series(request.libraryId))} /> : null}
              {media && canApprove && (request.status === 'pending' || request.status === 'approving') ? <Decision request={media} /> : null}
              <Comments request={request} comments={comments} />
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
