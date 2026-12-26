import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'

import type { MediaType } from '@/api/calendar'
import { listRequests, type MediaRequest } from '@/api/requests'
import { queuePauseLabel, useQueuePause, useTransferAction } from '@/features/activity/actions'
import { entryDetail, entryHref, shortDay, weekAhead } from '@/features/activity/agenda'
import { useToday, useWeek } from '@/features/activity/agenda-queries'
import { useApproval } from '@/features/activity/decide'
import { Rows } from '@/features/activity/downloads-screen'
import { describePolicy } from '@/features/activity/policy'
import { refetchEnabled, useQueue } from '@/features/activity/queries'
import { buildQueue, isSeeding } from '@/features/activity/transfers'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { NoAccess } from '@/ui/access'
import { Callout } from '@/ui/callout'
import { describeError } from '@/ui/errors'
import { formatRelative } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { useNeedsYou } from '@/ui/needs-you'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { requesterName, requestState, seasonScope } from '@/ui/request-status'
import { RoundButton } from '@/ui/round-button'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader, SectionLink } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { TabHeader } from '@/ui/tab-header'
import { Text } from '@/ui/text'

const shownRequests = 5
const shownFailures = 3
const shownTransfers = 6
const open = new Set(['pending', 'approving', 'approved'])
const hues: Record<MediaType, string> = { movie: colors.hueMovies, tv: colors.hueTv, music: colors.hueMusic }

// Everything the server is doing, most urgent first: what waits for the person, what is running, and what comes this week.
export function ActivityScreen() {
  const { can } = useSession()
  if (can('downloads.read') || can('requests.read') || can('library.read') || can('monitoring.read')) return <Activity />
  return <NoAccess tab="Activity" title="Nothing to follow here" note="Your role doesn’t include downloads, requests or the calendar. Ask an administrator to add one." />
}

function Activity() {
  const client = useApi()
  const router = useRouter()
  const { can } = useSession()
  const [downloads, calendar, approver] = [can('downloads.read'), can('library.read'), can('requests.approve')]
  const asksOthers = can('requests.read') && !approver
  const { waiting, requests, alerts } = useNeedsYou()
  const { usenet, torrents, policy } = useQueue(downloads)
  const pause = useQueuePause()
  const transferAction = useTransferAction()
  const today = useToday()
  const week = useWeek(today, calendar)
  const mine = useQuery({ queryKey: ['requests', 'mine'], queryFn: ({ signal }) => listRequests(client, {}, signal), enabled: asksOthers, refetchInterval: usePollInterval(60_000) })

  const effective = policy.data?.effective
  const queue = downloads ? buildQueue(usenet.data, torrents.data, effective?.paused) : buildQueue()
  const running = queue.active.filter((transfer) => !isSeeding(transfer))
  const notice = downloads && policy.data ? describePolicy(policy.data) : null
  const failedLoad = downloads ? [usenet, torrents, policy].find((query) => query.isError) : undefined
  const act = (transfer: Parameters<typeof transferAction.run>[0], action: Parameters<typeof transferAction.run>[1]) => void transferAction.run(transfer, action)
  const refresh = () => refetchEnabled(requests, alerts, usenet, torrents, policy, week, mine)

  return (
    <Screen top="none" onRefresh={refresh}>
      <TabHeader title="Activity">
        {downloads && (can('settings.read') || can('settings.write')) && <RoundButton label="Speed and schedule" ios="gauge.with.needle" android="speed" onPress={() => router.push(routes.downloadsPolicy)} />}
        {downloads && can('downloads.write') && policy.data && (
          <RoundButton
            label={queuePauseLabel(policy.data)}
            ios={policy.data.config.paused ? 'play.fill' : 'pause.fill'}
            android={policy.data.config.paused ? 'play_arrow' : 'pause'}
            busy={pause.busy}
            on={policy.data.config.paused}
            onPress={() => void pause.toggle(policy.data!)}
          />
        )}
      </TabHeader>

      {waiting.count > 0 && (
        <View style={styles.section}>
          <SectionHeader title="Needs you" action={waiting.requests.length > 0 ? <SectionLink label="All requests" href={routes.requests} /> : undefined} />
          {waiting.warnings.length > 0 && (
            <List>
              {waiting.warnings.map((warning) => (
                <ListRow
                  key={warning.key}
                  title={warning.title}
                  subtitle={warning.detail}
                  wrap
                  leading={<Icon ios="exclamationmark.triangle.fill" android="warning" size={18} tone={warning.tone} />}
                  href={warning.downloads ? routes.downloads : undefined}
                  chevron={warning.downloads}
                />
              ))}
            </List>
          )}
          {waiting.requests.length > 0 && <Review requests={waiting.requests.slice(0, shownRequests)} />}
          {queue.attention.length > 0 && <Rows transfers={queue.attention.slice(0, shownFailures)} onAction={act} pending={transferAction.pending} />}
          {queue.attention.length > shownFailures && <SectionLink label={`${queue.attention.length - shownFailures} more failed`} href={routes.downloads} />}
        </View>
      )}
      {requests.isError && approver && <Callout tone="warning" title="Requests could not be loaded">{describeError(requests.error).note}</Callout>}

      {downloads && (
        <View style={styles.section}>
          <SectionHeader title="Happening now" action={<SectionLink label="All downloads" href={routes.downloads} />} />
          {notice && (
            <Callout tone={notice.tone} title={notice.title}>
              {notice.detail || undefined}
            </Callout>
          )}
          {failedLoad && <Callout tone="warning" title="Some downloads could not be loaded">{describeError(failedLoad.error).note}</Callout>}
          {running.length > 0 ? (
            <Rows transfers={running.slice(0, shownTransfers)} onAction={act} pending={transferAction.pending} />
          ) : usenet.isPending || torrents.isPending ? (
            <SkeletonRows rows={2} label="Loading downloads" />
          ) : failedLoad ? null : (
            <Text tone="mutedForeground">Nothing is downloading.</Text>
          )}
        </View>
      )}

      {asksOthers && (
        <View style={styles.section}>
          <SectionHeader title="Your requests" action={<SectionLink label="All requests" href={routes.requests} />} />
          <QueryView query={mine} loading={<SkeletonRows rows={2} label="Loading requests" />} empty={{ when: (list) => list.requests.length === 0, title: 'No requests yet', note: 'Request a title from Explore to follow it here.' }}>
            {(list) => (
              <List>
                {[...list.requests.filter((request) => open.has(request.status)), ...list.requests.filter((request) => !open.has(request.status))].slice(0, shownRequests).map((request) => (
                  <ListRow
                    key={request.id}
                    title={request.title}
                    subtitle={<StatusLabel status={requestState(request, false)} />}
                    leading={<Poster src={request.poster} title={request.title} kind={request.mediaType} width={40} />}
                    href={routes.request(request.id)}
                    chevron
                  />
                ))}
              </List>
            )}
          </QueryView>
        </View>
      )}

      {calendar && (
        <View style={styles.section}>
          <SectionHeader title="Coming up" action={<SectionLink label="Calendar" href={routes.calendar} />} />
          <QueryView query={week} loading={<SkeletonRows rows={2} label="Loading the week" />}>
            {(view) => <Week {...weekAhead(view.entries, today)} today={today} />}
          </QueryView>
        </View>
      )}
    </Screen>
  )
}

// Requests answered where they are listed. A decline owes the person a reason, so it goes to the request's own page.
function Review({ requests }: { requests: MediaRequest[] }) {
  const router = useRouter()
  const { approve, pending } = useApproval()
  return (
    <List>
      {requests.map((request) => (
        <ListRow
          key={request.id}
          title={request.year ? `${request.title} (${request.year})` : request.title}
          subtitle={[requesterName(request), request.mediaType === 'tv' && seasonScope(request.seasons), formatRelative(request.createdAt)].filter(Boolean).join(' · ')}
          leading={<Poster src={request.poster} title={request.title} kind={request.mediaType} width={40} />}
          href={routes.request(request.id)}
          menu={
            <View style={styles.answers}>
              <Answer label={`Decline ${request.title}`} ios="xmark" android="close" disabled={pending !== undefined} onPress={() => router.push(routes.request(request.id, { decline: true }))} />
              <Answer label={`Approve ${request.title}`} ios="checkmark" android="check" primary busy={pending === request.id} disabled={pending !== undefined} onPress={() => void approve(request)} />
            </View>
          }
        />
      ))}
    </List>
  )
}

function Answer({ label, ios, android, primary = false, busy = false, disabled, onPress }: { label: string; ios: 'xmark' | 'checkmark'; android: 'close' | 'check'; primary?: boolean; busy?: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.answer, primary && styles.approve, pressed && styles.pressed, disabled && !busy && styles.disabled]}>
      {busy ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Icon ios={ios} android={android} size={17} tone={primary ? 'primaryForeground' : 'mutedForeground'} />}
    </Pressable>
  )
}

function Week({ days, next, today }: ReturnType<typeof weekAhead> & { today: string }) {
  return (
    <>
      <View style={styles.week} accessible accessibilityLabel={next.length ? `${next.length} releases in the next seven days` : 'No releases in the next seven days'}>
        {days.map(({ day, kinds }) => {
          const date = new Date(`${day}T12:00:00`)
          const isToday = day === today
          return (
            <View key={day} style={styles.day}>
              <Text variant="caption" tone="faintForeground" maxFontSizeMultiplier={1.3}>
                {date.toLocaleDateString(undefined, { weekday: 'narrow' })}
              </Text>
              <View style={[styles.date, isToday && styles.today]}>
                <Text variant="section" tone={isToday ? 'primaryForeground' : 'foreground'} maxFontSizeMultiplier={1.2} style={styles.figures}>
                  {date.getDate()}
                </Text>
              </View>
              <View style={styles.kinds}>
                {kinds.map((kind) => (
                  <View key={kind} style={[styles.kind, { backgroundColor: hues[kind] }]} />
                ))}
              </View>
            </View>
          )
        })}
      </View>
      {next.length > 0 ? (
        <List>
          {next.map(({ day, entry }) => (
            <ListRow
              key={entry.id}
              title={entry.title}
              subtitle={entryDetail(entry)}
              leading={<View style={[styles.kind, styles.mark, { backgroundColor: hues[entry.mediaType] }]} />}
              trailing={
                <Text variant="label" tone="mutedForeground">
                  {shortDay(day, today)}
                </Text>
              }
              href={entryHref(entry)}
            />
          ))}
        </List>
      ) : (
        <Text tone="mutedForeground">Nothing comes out this week.</Text>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  answers: { flexDirection: 'row', gap: space.sm },
  answer: { width: 44, height: 44, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.borderStrong },
  approve: { backgroundColor: colors.primary, borderColor: colors.primary },
  pressed: { opacity: 0.7, transform: [{ scale: 0.94 }] },
  disabled: { opacity: 0.4 },
  week: { flexDirection: 'row' },
  day: { flex: 1, alignItems: 'center', gap: space.xs + 1 },
  date: { minWidth: 34, height: 34, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  today: { backgroundColor: colors.primary },
  figures: { fontVariant: ['tabular-nums'] },
  kinds: { height: 5, flexDirection: 'row', gap: 3 },
  kind: { width: 5, height: 5, borderRadius: 3 },
  mark: { width: 7, height: 7, borderRadius: 4 },
})
