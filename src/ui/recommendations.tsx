import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import {
  candidatePoster,
  dismissPick,
  recommendations,
  refreshRecommendations,
  requestPick,
  visiblePicks,
  type Candidate,
  type Scope,
  type TailoredView,
} from '@/api/recommendations'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { MediaRail } from '@/ui/cinematic'
import { confirm, notify } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { formatRelative, unknown } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { usePageSize } from '@/ui/page'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

type PickProps = {
  candidate: Candidate
  index: number
  recommendation: string
  dismissing: boolean
  onDismiss: (index: number) => void
  onAccepted: (index: number) => void
}

function PickCard({ candidate, index, recommendation, dismissing, onDismiss, onAccepted }: PickProps) {
  const { can } = useSession()
  const client = useApi()
  const queries = useQueryClient()
  const router = useRouter()
  const { width } = usePageSize()
  const { title, artist, year, reason, mediaType, tmdbId, providerId, rating, genres } = candidate
  const href = mediaType !== 'music' ? routes.exploreTitle(mediaType, tmdbId || providerId) : undefined
  const request = useMutation({ mutationFn: () => requestPick(client, recommendation, index) })

  const ask = () =>
    confirm({
      title: `Request ${title}?`,
      message: `Your server will receive a request for this ${mediaType === 'music' ? 'album' : 'movie'}.`,
      confirmLabel: 'Request',
      destructive: false,
      action: async () => {
        const result = await request.mutateAsync()
        onAccepted(index)
        void queries.invalidateQueries({ queryKey: ['recommendations'] })
        void queries.invalidateQueries({ queryKey: ['requests'] })
        void queries.invalidateQueries({ queryKey: ['explore'] })
        if (result.request?.id && can('requests.read')) router.push(routes.request(result.request.id))
        else notify('Request sent', title)
      },
    })

  const meta = [
    artist || (mediaType === 'tv' ? 'Series' : mediaType === 'movie' ? 'Movie' : 'Album'),
    year > 0 ? String(year) : null,
    rating && rating > 0 ? `★ ${rating.toFixed(1)}` : null,
    genres?.[0] || null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <View style={[styles.card, { width: Math.min(width - space.xl * 2, 344) }]}>
      <View style={styles.row}>
        <Poster src={candidatePoster(candidate)} title={title} kind={mediaType} width={78} />
        <View style={styles.info}>
          <View style={styles.titleRow}>
            <Text variant="section" numberOfLines={2} style={styles.title}>
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Dismiss ${title}`}
              hitSlop={10}
              disabled={dismissing || request.isPending}
              onPress={() => onDismiss(index)}
              style={({ pressed }) => [styles.dismiss, pressed && styles.pressed, dismissing && styles.disabled]}>
              <Icon ios="xmark" android="close" size={14} tone="faintForeground" />
            </Pressable>
          </View>
          {meta ? (
            <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
              {meta}
            </Text>
          ) : null}
          {!!reason && (
            <Text variant="label" numberOfLines={4} style={styles.reason}>
              {reason}
            </Text>
          )}
        </View>
      </View>
      {(href || (can('requests.write') && mediaType !== 'tv')) && (
        <View style={styles.actions}>
          {href && (
            <View style={styles.fill}>
              <Button label={mediaType === 'tv' && can('requests.write') ? 'Choose seasons' : 'Details'} variant="outline" size="sm" onPress={() => router.push(href)} />
            </View>
          )}
          {can('requests.write') && mediaType !== 'tv' && (
            <View style={styles.fill}>
              <Button label="Request" accessibilityLabel={`Request ${title}`} variant="outline" size="sm" busy={request.isPending} onPress={ask} />
            </View>
          )}
        </View>
      )}
    </View>
  )
}

export function Recommendations({ scope, empty }: { scope: Scope; empty?: ReactNode }) {
  const { can, user } = useSession()
  const client = useApi()
  const queries = useQueryClient()
  const allowed = can('library.read')
  const fallback = usePollInterval(5_000)
  const queryKey = ['recommendations', scope, user?.id] as const
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => recommendations(client, scope, signal),
    enabled: allowed,
    refetchInterval: ({ state }) => (state.data?.refreshing ? fallback : false),
  })

  const refresh = useMutation({
    mutationFn: () => refreshRecommendations(client, scope),
    onSuccess: (fresh) => {
      queries.setQueryData(queryKey, fresh)
    },
  })

  // Patch only the acted-on index; raw dismiss/accept responses skip the tailored view's ownership filtering.
  const markCandidate = (id: string, index: number, patch: Partial<Pick<Candidate, 'dismissed' | 'accepted'>>) => {
    queries.setQueryData<TailoredView | null>(queryKey, (current) => {
      if (!current?.recommendation || current.recommendation.id !== id) return current
      return {
        ...current,
        recommendation: {
          ...current.recommendation,
          candidates: current.recommendation.candidates.map((candidate, candidateIndex) => (candidateIndex === index ? { ...candidate, ...patch } : candidate)),
        },
      }
    })
  }

  const dismiss = useMutation({
    mutationFn: ({ id, index }: { id: string; index: number }) => dismissPick(client, id, index),
    onSuccess: (_updated, { id, index }) => {
      markCandidate(id, index, { dismissed: true })
    },
    onError: (error) => {
      notify('Could not dismiss pick', describeError(error).note)
    },
  })

  if (!allowed) return null
  if (query.isError) {
    return (
      <Callout
        tone="warning"
        title="Recommendations could not be loaded"
        action={<Button label="Try again" size="sm" variant="outline" onPress={() => void query.refetch()} />}
      />
    )
  }

  const view = query.data
  if (query.isPending) return null
  if (!view?.aiConfigured) return empty ? <>{empty}</> : null

  const title = scope === 'music' ? 'Albums for you' : 'Picked for you'
  const picks = visiblePicks(view, scope)
  const id = view.recommendation?.id
  const busy = refresh.isPending || view.refreshing
  const age = formatRelative(view.recommendation?.createdAt)
  const basis = view.signals.length > 0 ? `Based on ${view.signals.map((signal) => signal.replace(/^Your\b/, 'your')).join(', ')}` : ''
  const subtitle = busy && picks.length === 0 ? 'Personalizing picks from your library…' : [basis, age !== unknown ? age : ''].filter(Boolean).join(' · ')

  const refreshAction = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={busy ? 'Refreshing picks' : 'Refresh picks'}
      disabled={busy}
      hitSlop={8}
      onPress={() => refresh.mutate()}
      style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed, busy && styles.disabled]}>
      <Icon ios="arrow.clockwise" android="refresh" size={12} tone="foreground" />
      <Text variant="caption" tone="foreground" style={styles.refreshLabel}>
        {busy ? 'Refreshing…' : 'Refresh'}
      </Text>
    </Pressable>
  )

  return (
    <View style={styles.block}>
      {id && picks.length > 0 ? (
        <>
          <MediaRail
            title={title}
            action={refreshAction}
            items={picks}
            keyOf={({ index }) => `${id}-${index}`}
            render={(item) => (
              <PickCard
                {...item}
                recommendation={id}
                dismissing={dismiss.isPending && dismiss.variables?.index === item.index}
                onDismiss={(index) => dismiss.mutate({ id, index })}
                onAccepted={(index) => markCandidate(id, index, { accepted: true })}
              />
            )}
          />
          {subtitle ? (
            <Text variant="label" tone="mutedForeground" numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </>
      ) : (
        <View style={styles.block}>
          <SectionHeader title={title} action={refreshAction} />
          {busy ? (
            <SkeletonRows rows={2} label="Finding recommendations" />
          ) : (
            <View style={styles.emptyCard}>
              <Text variant="label" tone="mutedForeground">
                {scope === 'music'
                  ? 'No active album picks right now. Generate a fresh batch tailored to your music library.'
                  : 'No active picks right now. Generate a fresh batch tailored to your library.'}
              </Text>
              <Button label="Generate picks" size="sm" variant="outline" busy={refresh.isPending} onPress={() => refresh.mutate()} />
            </View>
          )}
        </View>
      )}
      {refresh.isError ? (
        <Callout tone="warning" title="Could not refresh picks">
          {describeError(refresh.error).note}
        </Callout>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  card: {
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    padding: space.md,
    justifyContent: 'space-between',
  },
  row: { gap: space.md, flexDirection: 'row', alignItems: 'flex-start' },
  info: { flex: 1, minWidth: 0, gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.xs },
  title: { flex: 1 },
  dismiss: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginTop: -2, marginRight: -4 },
  reason: { color: 'rgba(245,245,247,0.82)', lineHeight: 17 },
  figures: { fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fill: { flex: 1 },
  refreshPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 30,
    paddingHorizontal: space.md,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  refreshLabel: { fontWeight: '600' },
  emptyCard: {
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.lg,
    alignItems: 'flex-start',
  },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
})
