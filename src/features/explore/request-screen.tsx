import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { getTitle, type AddChoice, type TitleType } from '@/api/discovery'
import { getMovie } from '@/api/movies'
import { approveRequest, commentOnRequest, declineRequest, getRequest, type ApproveInput, type MediaRequest } from '@/api/requests'
import { getSeries } from '@/api/tv'
import { AddChoices, chosenPlaces, useAddOptions } from '@/features/explore/add-choices'
import {
  approvalChoice,
  approvePayload,
  changedChoices,
  decisionLabel,
  decisions,
  describeApproval,
  requesterName,
  requestLibraryHref,
  requestState,
  type LibraryEntry,
} from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm, notify } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { formatRelative } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

type TitleRequest = MediaRequest & { mediaType: TitleType }

// The library entry an approval would change, so its confirmation says what the server will really do; unreadable
// when the title is in the library but this account cannot read it, unknown when Explore cannot say whether it is there,
// loading until it is known. Explore's title lookup needs library.read too, so without it only the request can tell.
export function useLibraryEntry(request: TitleRequest): { loading: boolean; entry?: LibraryEntry | null | 'unreadable' } {
  const client = useApi()
  const readable = useSession().can('library.read')
  const title = useQuery({
    queryKey: ['explore', 'title', request.mediaType, request.providerId],
    queryFn: ({ signal }) => getTitle(client, request.mediaType, { imdb: request.providerId }, signal),
    enabled: readable,
  })
  const id = title.data?.card.libraryId
  // A library ID still cached from before library.read was revoked must not be read.
  const movie = useQuery({ queryKey: ['movies', 'detail', id], queryFn: ({ signal }) => getMovie(client, id!, signal), enabled: readable && !!id && request.mediaType === 'movie' })
  const series = useQuery({ queryKey: ['tv', 'detail', id], queryFn: ({ signal }) => getSeries(client, id!, signal), enabled: readable && !!id && request.mediaType === 'tv' })
  const item = request.mediaType === 'movie' ? movie : series
  if (!readable) return { loading: false, entry: request.libraryId ? 'unreadable' : undefined }
  if (title.isPending || (id && item.isPending)) return { loading: true }
  if (!title.data) return { loading: false }
  if (!id) return { loading: false, entry: null }
  if (!item.data) return { loading: false, entry: 'unreadable' }
  // Series without autoDownload come from servers on which every series downloads automatically.
  const hasFiles = request.mediaType === 'movie' ? !!movie.data?.files?.length : !!series.data?.downloaded
  const entry = { monitored: item.data.monitored, autoDownload: item.data.autoDownload !== false, complete: item.data.status === 'available', hasFiles, profileId: item.data.profileId }
  return { loading: false, entry }
}

// Monitoring, quality, and folder for a movie or series: the approver's edits over the latest saved approval, so the
// confirmation describes, and the approval sends, only what the approver chose and what the server will keep.
function TitleApproval({ request, busy, disabled, onApprove }: { request: TitleRequest; busy: boolean; disabled: boolean; onApprove: (message: string, input: ApproveInput) => void }) {
  const options = useAddOptions(request.mediaType)
  const [edits, setEdits] = useState<Partial<AddChoice>>({})
  const choice = { ...approvalChoice(request.mediaType, request.delivery.approval), ...edits } as AddChoice
  const library = useLibraryEntry(request)
  const change = (next: AddChoice) => setEdits({ ...edits, ...changedChoices(choice, next) })
  return (
    <>
      <AddChoices choice={choice} onChange={change} options={options} />
      <Button
        label="Approve"
        busy={busy || library.loading}
        disabled={disabled || library.loading}
        onPress={() => onApprove(describeApproval(request.title, choice, library.entry, chosenPlaces(choice, options, !library.entry)), approvePayload(edits))}
      />
    </>
  )
}

// Approve, with the title page's choices for movies and series, or decline a pending request with a reason the requester will read.
// reload is set while the request's last load failed: what it shows may be out of date, such as after a failed approval that
// saved its choices, so nothing is decided from it until it loads again.
function Decision({ request, reload }: { request: MediaRequest; reload?: { retry: () => void; retrying: boolean } }) {
  const client = useApi()
  const queries = useQueryClient()
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const held = busy || !!reload
  // Writes go through the mutation cache, so a 401 or 403 makes the session check the account again.
  const write = useMutation({ mutationFn: (act: () => Promise<unknown>) => act() }).mutateAsync
  const decide = async (title: string, message: string, label: string, destructive: boolean, act: () => Promise<unknown>) => {
    setBusy(true)
    await confirm({ title, message, confirmLabel: label, destructive, action: act })
    setBusy(false)
  }
  const done = () => queries.invalidateQueries({ queryKey: ['requests'] })
  // The message describes this render's saved approval, so a failure is never retried with it: the server may have saved the
  // choices before failing. The request reloads, and the form, showing what is saved now, asks for a new confirmation.
  const approve = (message: string, input: ApproveInput) =>
    decide(`Approve ${request.title}?`, message, 'Approve', false, () =>
      write(() => approveRequest(client, request.id, input, request.delivery.approval))
        .catch((error: unknown) => notify('Approve failed', describeError(error).note))
        .finally(done),
    )
  return (
    <View style={styles.block}>
      {reload ? (
        <Callout tone="warning" action={<Button label="Reload" variant="outline" busy={reload.retrying} onPress={reload.retry} />}>
          Approve and Decline wait until the request loads again.
        </Callout>
      ) : null}
      {request.mediaType === 'music' ? (
        <Button label="Approve" busy={busy && !declining} disabled={held} onPress={() => approve(`${request.title} will be added to the music library, and Constellarr will look for it. If the album is already there, a better release may download and replace its tracks.`, {})} />
      ) : (
        <TitleApproval request={request as TitleRequest} busy={busy && !declining} disabled={held} onApprove={approve} />
      )}
      {decisions(request.status).decline &&
        (declining ? (
          <>
            <TextField label="Reason for declining" value={reason} onChangeText={setReason} autoCapitalize="sentences" autoCorrect autoFocus maxLength={500} />
            <Button
              label="Decline request"
              variant="outline"
              busy={busy && declining}
              disabled={!reason.trim() || held}
              onPress={() =>
                decide(`Decline ${request.title}?`, `${requesterName(request)} will see it was declined: “${reason.trim()}”`, 'Decline', true, async () => {
                  await write(() => declineRequest(client, request.id, reason))
                  await done()
                })
              }
            />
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
          const library = requestLibraryHref(request)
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
                {request.decidedAt ? (
                  <ListRow
                    title={decisionLabel(request.status)}
                    subtitle={`${requesterName({ userId: request.decidedBy, userName: request.decidedByName }, user?.id)} · ${formatRelative(request.decidedAt)}`}
                  />
                ) : null}
              </List>
              {library ? <Button label="Open in library" variant="outline" onPress={() => router.push(library)} /> : null}
              {canApprove && decisions(request.status).approve ? <Decision key={request.status} request={request} reload={detail.isError ? { retry: () => void detail.refetch(), retrying: detail.isFetching } : undefined} /> : null}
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
