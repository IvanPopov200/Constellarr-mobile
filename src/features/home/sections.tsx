import { useRouter, type Href } from 'expo-router'
import type { ReactNode } from 'react'
import { FlatList, Linking, Pressable, StyleSheet, View } from 'react-native'

import type { JellyfinItem } from '@/api/home'
import type { MediaRequest } from '@/api/requests'
import { playerHref } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { formatDuration, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { Callout } from '@/ui/callout'
import { describeError } from '@/ui/errors'
import { ErrorState } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters, SkeletonRows } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { requestState } from '@/ui/request-status'
import { calendarHref, downloadsHref, jellyfinLabel, jellyfinTarget, watchedPercent, type ActiveTransfer, type AttentionItem, type Part, type RecentCard, type UpcomingRow } from '@/features/home/home-model'

const posterWidth = 112

// One trailing link in a section header, such as "All downloads".
function SeeAll({ label, href }: { label: string; href: Href }) {
  const router = useRouter()
  return (
    <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push(href)} style={({ pressed }) => pressed && styles.pressed}>
      <Text variant="label" tone="mutedForeground">
        {label}
      </Text>
    </Pressable>
  )
}

type SectionProps = { title: string; action?: { label: string; href: Href }; children: ReactNode }

export function Section({ title, action, children }: SectionProps) {
  return (
    <View style={styles.section}>
      <SectionHeader title={title} action={action && <SeeAll {...action} />} />
      {children}
    </View>
  )
}

// A section's own loading and failure, so one failing list never takes the rest of Home with it.
export function SectionState({ title, error, onRetry, posters = false }: { title: string; error?: unknown; onRetry: () => void; posters?: boolean }) {
  return (
    <Section title={title}>
      {error ? <ErrorState error={error} onRetry={onRetry} /> : posters ? <SkeletonPosters count={3} label={`Loading ${title}`} /> : <SkeletonRows rows={3} label={`Loading ${title}`} />}
    </Section>
  )
}

// A section from several sources: what loaded, with any failure beside it; a skeleton or the failure while nothing did.
// quiet sections stay hidden while loading, so an empty queue never flashes a placeholder.
export function PartView<T>({ title, part, onRetry, posters, quiet, children }: { title: string; part: Part<T>; onRetry: () => void; posters?: boolean; quiet?: boolean; children: (rows: T[]) => ReactNode }) {
  if (part.rows.length > 0) {
    return (
      <>
        {children(part.rows)}
        {part.error ? (
          <Callout tone="warning" title={`Some of ${title} could not be loaded`}>
            {describeError(part.error).note}
          </Callout>
        ) : null}
      </>
    )
  }
  if (part.error || (part.loading && !quiet)) return <SectionState title={title} error={part.error} onRetry={onRetry} posters={posters} />
  return null
}

// A titled horizontal rail of posters, bleeding to the screen edges inside the standard gutter.
function Rail<T>({ title, items, keyOf, render }: { title: string; items: T[]; keyOf: (item: T) => string; render: (item: T) => ReactNode }) {
  return (
    <View style={styles.section}>
      <SectionHeader title={title} />
      <FlatList
        horizontal
        data={items}
        keyExtractor={keyOf}
        renderItem={({ item }) => <>{render(item)}</>}
        showsHorizontalScrollIndicator={false}
        style={styles.rail}
        contentContainerStyle={styles.railContent}
      />
    </View>
  )
}

// Artwork, the title, then one line of state, as the library grid shows a title.
function Card({ art, title, label, onPress, children }: { art: ReactNode; title: string; label: string; onPress?: () => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      {art}
      <Text variant="label" numberOfLines={1} style={styles.cardTitle}>
        {title}
      </Text>
      {children}
    </Pressable>
  )
}

// Matched titles play here from where the person stopped; the rest open in Jellyfin.
function JellyfinCard({ item, resume }: { item: JellyfinItem; resume: boolean }) {
  const router = useRouter()
  const target = jellyfinTarget(item)
  const { title, detail } = jellyfinLabel(item)
  const url = item.jellyfinURL
  const left = item.duration > item.position ? `${formatDuration(item.duration - item.position)} left` : ''
  const open = target ? () => router.push(playerHref(target)) : url ? () => Linking.openURL(url) : undefined
  return (
    <Card
      title={title}
      label={[title, detail, resume && left].filter(Boolean).join(', ')}
      onPress={open}
      art={
        <>
          <Poster src={item.poster} title={title} kind={item.kind === 'movie' ? 'movie' : 'tv'} width={posterWidth} />
          {resume && <ProgressBar percent={watchedPercent(item)} active={false} label={`${title} watched`} />}
        </>
      }>
      <Text variant="label" tone="faintForeground" numberOfLines={1}>
        {detail || (resume ? left : target ? 'Play' : 'Open in Jellyfin')}
      </Text>
    </Card>
  )
}

export function JellyfinRail({ title, items, resume }: { title: string; items: JellyfinItem[]; resume: boolean }) {
  return <Rail title={title} items={items} keyOf={(item) => item.id} render={(item) => <JellyfinCard item={item} resume={resume} />} />
}

export function RecentRail({ cards }: { cards: RecentCard[] }) {
  const router = useRouter()
  return (
    <Rail
      title="Recently added"
      items={cards}
      keyOf={(card) => card.key}
      render={(card) => (
        <Card title={card.title} label={[card.title, card.status?.label].filter(Boolean).join(', ')} onPress={() => router.push(card.href)} art={<Poster src={card.poster} title={card.title} kind={card.kind} width={posterWidth} />}>
          {card.status ? <StatusLabel status={card.status} /> : <Text variant="label" tone="faintForeground">{card.meta}</Text>}
        </Card>
      )}
    />
  )
}

function Mark({ tone }: { tone: AttentionItem['tone'] }) {
  return (
    <View style={styles.mark}>
      <Icon ios="exclamationmark.triangle" android="warning" tone={tone} />
    </View>
  )
}

export function Attention({ items }: { items: AttentionItem[] }) {
  return (
    <Section title="Needs attention">
      <List>
        {items.map((item) => (
          <ListRow
            key={item.key}
            title={item.title}
            subtitle={item.detail}
            wrap
            leading={item.kind ? <Poster src={item.poster} title={item.title} kind={item.kind} width={36} /> : <Mark tone={item.tone} />}
            href={item.href}
            chevron={Boolean(item.href)}
          />
        ))}
      </List>
    </Section>
  )
}

// Fixed lines per row with tabular figures, so progress ticks never move the layout.
export function Downloading({ transfers, shown }: { transfers: ActiveTransfer[]; shown: number }) {
  return (
    <Section title="Downloading now" action={{ label: 'All downloads', href: downloadsHref }}>
      <List>
        {transfers.slice(0, shown).map((transfer) => {
          const figures = transfer.bytesPerSecond > 0 ? [formatSpeed(transfer.bytesPerSecond), transfer.remainingSeconds !== null && `${formatDuration(transfer.remainingSeconds)} left`].filter(Boolean).join(' · ') : ''
          return (
            <ListRow
              key={transfer.key}
              title={transfer.title}
              leading={transfer.kind ? <Poster src={transfer.poster} title={transfer.title} kind={transfer.kind} width={36} /> : <DownloadMark />}
              subtitle={
                <View style={styles.transfer}>
                  <ProgressBar percent={transfer.percent} active={transfer.status.live ?? false} label={`${transfer.title} progress`} />
                  <View style={styles.meta}>
                    <View style={styles.status}>
                      <StatusLabel status={transfer.status} />
                    </View>
                    {figures ? (
                      <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
                        {figures}
                      </Text>
                    ) : null}
                  </View>
                </View>
              }
              href={transfer.href}
              chevron
            />
          )
        })}
      </List>
    </Section>
  )
}

function DownloadMark() {
  return (
    <View style={[styles.mark, styles.download]}>
      <Icon ios="arrow.down.circle" android="download" size={18} tone="faintForeground" />
    </View>
  )
}

export function ComingUp({ rows }: { rows: UpcomingRow[] }) {
  return (
    <Section title="Coming up" action={{ label: 'Calendar', href: calendarHref }}>
      <List>
        {rows.map((row) => (
          <ListRow key={row.key} title={row.title} subtitle={row.detail} leading={<Poster src={row.poster} title={row.title} kind={row.kind} width={32} />} href={row.href} chevron={Boolean(row.href)} />
        ))}
      </List>
    </Section>
  )
}

export function YourRequests({ requests }: { requests: MediaRequest[] }) {
  return (
    <Section title="Your requests">
      <List>
        {requests.map((request) => (
          <ListRow
            key={request.id}
            title={request.title}
            subtitle={<StatusLabel status={requestState(request, false)} />}
            leading={<Poster src={request.poster} title={request.title} kind={request.mediaType} width={32} />}
            href={routes.request(request.id)}
            chevron
          />
        ))}
      </List>
    </Section>
  )
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  rail: { marginHorizontal: -space.lg },
  railContent: { paddingHorizontal: space.lg, gap: space.md },
  card: { width: posterWidth, gap: space.xs },
  cardTitle: { fontWeight: '600', marginTop: space.xs },
  pressed: { opacity: 0.7 },
  mark: { width: 36, alignItems: 'center' },
  download: { height: 36, borderRadius: radius.md, backgroundColor: colors.raised, justifyContent: 'center' },
  transfer: { gap: space.xs + 2, paddingTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  status: { flexShrink: 1 },
  figures: { flexShrink: 0, marginLeft: 'auto', fontVariant: ['tabular-nums'] },
})
