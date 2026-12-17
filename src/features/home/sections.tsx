import { Image } from 'expo-image'
import { useRouter, type Href } from 'expo-router'
import type { ReactNode } from 'react'
import { Linking, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'

import type { ExploreRow } from '@/api/discovery'
import type { JellyfinItem } from '@/api/home'
import type { MediaRequest } from '@/api/requests'
import { playerHref } from '@/player'
import { useApi } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { Billboard, GlassPill, MediaRail, PosterTile } from '@/ui/cinematic'
import { describeError } from '@/ui/errors'
import { formatDuration, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { artworkSource, Poster } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { ErrorState } from '@/ui/query-view'
import { requestState } from '@/ui/request-status'
import { exploreCardHref, routes } from '@/ui/routes'
import { SectionHeader, SectionLink } from '@/ui/section-header'
import { SkeletonPosters, SkeletonRows } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { exploreCardStatus } from '@/ui/title-status'
import {
  calendarHref,
  downloadsHref,
  jellyfinHref,
  jellyfinLabel,
  jellyfinRemaining,
  jellyfinTarget,
  watchedPercent,
  type ActiveTransfer,
  type AttentionItem,
  type Part,
  type RecentCard,
  type Spotlight,
  type UpcomingRow,
} from '@/features/home/home-model'

const libraryHref = '/library' as Href
const watchCardWidth = 276
const upcomingWidth = 128

type SectionProps = { title: string; action?: { label: string; href: Href }; children: ReactNode }

export function Section({ title, action, children }: SectionProps) {
  return (
    <View style={styles.section}>
      <SectionHeader title={title} action={action && <SectionLink label={action.label} href={action.href} />} />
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

// Full-bleed Spotlight Hero at the top of Home: leads with Explore trending, or resumes active playback, or showcases the latest library addition.
export function HomeSpotlight({ spotlight }: { spotlight: Spotlight }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const height = Math.min(430, Math.max(356, Math.round(width * 0.96)))

  if (spotlight.kind === 'explore') {
    const { card, rowTitle } = spotlight
    const href = exploreCardHref(card)
    const status = exploreCardStatus(card)
    const meta = [card.year ? String(card.year) : null, card.mediaType === 'movie' ? 'Movie' : 'Series'].filter(Boolean).join(' · ')
    return (
      <Billboard
        eyebrow={rowTitle}
        title={card.title}
        meta={meta}
        summary={card.overview}
        backdrop={card.backdrop}
        poster={card.poster}
        kind={card.mediaType}
        rating={card.rating}
        status={status}
        width={width}
        height={height}
        onPress={() => router.push(href)}
        actions={
          <>
            <View style={styles.heroPrimary}>
              <Button
                label={card.libraryId ? 'Open in library' : 'View title'}
                size="sm"
                pill
                icon={<Icon ios={card.libraryId ? 'play.fill' : 'sparkles'} android={card.libraryId ? 'play_arrow' : 'auto_awesome'} size={14} tone="primaryForeground" />}
                onPress={() => router.push(href)}
              />
            </View>
            <Button
              label="Explore"
              variant="glass"
              size="sm"
              pill
              icon={<Icon ios="safari" android="explore" size={14} tone="foreground" />}
              onPress={() => router.navigate(routes.explore)}
            />
          </>
        }
      />
    )
  }

  if (spotlight.kind === 'resume') {
    const { item } = spotlight
    const target = jellyfinTarget(item)
    const href = jellyfinHref(item)
    const { title, detail } = jellyfinLabel(item)
    const left = jellyfinRemaining(item)
    const percent = watchedPercent(item)
    const open = target ? () => router.push(playerHref(target)) : href ? () => router.push(href) : item.url ? () => Linking.openURL(item.url) : undefined
    return (
      <Billboard
        eyebrow="Continue watching"
        title={title}
        meta={[detail, left].filter(Boolean).join(' · ')}
        poster={item.image}
        kind={item.mediaType}
        progress={percent > 0 ? percent : undefined}
        width={width}
        height={Math.min(390, height)}
        onPress={open}
        actions={
          open ? (
            <View style={styles.heroPrimary}>
              <Button
                label={target ? 'Resume' : href ? 'Open in library' : 'Open in Jellyfin'}
                size="sm"
                pill
                icon={<Icon ios="play.fill" android="play_arrow" size={14} tone="primaryForeground" />}
                onPress={open}
              />
            </View>
          ) : undefined
        }
      />
    )
  }

  const { card } = spotlight
  return (
    <Billboard
      eyebrow="Recently added"
      title={card.title}
      meta={[card.meta, card.kind === 'movie' ? 'Movie' : 'Series'].filter(Boolean).join(' · ')}
      poster={card.poster}
      kind={card.kind}
      status={card.status}
      width={width}
      height={Math.min(390, height)}
      onPress={() => router.push(card.href)}
      actions={
        <View style={styles.heroPrimary}>
          <Button
            label="View title"
            size="sm"
            pill
            icon={<Icon ios="play.fill" android="play_arrow" size={14} tone="primaryForeground" />}
            onPress={() => router.push(card.href)}
          />
        </View>
      }
    />
  )
}

// Wide horizontal watch card: atmospheric blurred backdrop + crisp portrait poster + play badge + flush progress bar.
function WatchCard({ item, resume }: { item: JellyfinItem; resume: boolean }) {
  const router = useRouter()
  const { authorized } = useApi()
  const target = jellyfinTarget(item)
  const href = jellyfinHref(item)
  const { title, detail } = jellyfinLabel(item)
  const left = jellyfinRemaining(item)
  const percent = watchedPercent(item)
  const open = target ? () => router.push(playerHref(target)) : href ? () => router.push(href) : item.url ? () => Linking.openURL(item.url) : undefined
  const ambiance = artworkSource(authorized, item.image, 192)
  const footnote = resume ? left || (item.year ? String(item.year) : 'In progress') : target ? 'Ready to play' : href ? 'Open in library' : item.url ? 'Open in Jellyfin' : ''

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, detail, resume && left].filter(Boolean).join(', ')}
      disabled={!open}
      onPress={open}
      style={({ pressed }) => [styles.watchCard, pressed && styles.cardPressed]}>
      {ambiance && <Image source={ambiance} style={[StyleSheet.absoluteFill, styles.watchBlur]} contentFit="cover" blurRadius={20} />}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.watchScrim]} />
      <View style={styles.watchBody}>
        <Poster src={item.image} title={title} kind={item.mediaType} width={62} rounded={radius.md} />
        <View style={styles.watchInfo}>
          <Text variant="section" numberOfLines={2} style={styles.watchTitle}>
            {title}
          </Text>
          {detail ? (
            <Text variant="label" tone="mutedForeground" numberOfLines={1}>
              {detail}
            </Text>
          ) : null}
          {footnote ? (
            <Text variant="caption" tone="faintForeground" numberOfLines={1} style={styles.tabular}>
              {footnote}
            </Text>
          ) : null}
        </View>
        {open ? (
          <View style={styles.playPill}>
            <Icon ios="play.fill" android="play_arrow" size={13} tone="primaryForeground" />
          </View>
        ) : null}
      </View>
      {resume && percent > 0 && (
        <View style={styles.watchProgress}>
          <ProgressBar percent={percent} active flush label={`${title} watched`} />
        </View>
      )}
    </Pressable>
  )
}

export function JellyfinRail({ title, items, resume }: { title: string; items: JellyfinItem[]; resume: boolean }) {
  return <MediaRail title={title} items={items} keyOf={(item) => item.id} render={(item) => <WatchCard item={item} resume={resume} />} />
}

export function ExploreHomeRail({ row }: { row: ExploreRow }) {
  const router = useRouter()
  return (
    <MediaRail
      title={row.title}
      action={<SectionLink label="Explore" onPress={() => router.navigate(routes.explore)} />}
      items={row.cards}
      keyOf={(card) => `${card.mediaType}-${card.tmdbId}`}
      render={(card) => {
        const status = exploreCardStatus(card)
        return (
          <PosterTile
            title={card.title}
            subtitle={card.year ? String(card.year) : card.mediaType === 'movie' ? 'Movie' : 'Series'}
            poster={card.poster}
            kind={card.mediaType}
            status={status}
            inLibrary={card.libraryStatus === 'available'}
            rating={card.rating}
            progress={card.libraryStatus === 'downloading' ? card.progress : undefined}
            onPress={() => router.push(exploreCardHref(card))}
          />
        )
      }}
    />
  )
}

export function RecentRail({ cards }: { cards: RecentCard[] }) {
  const router = useRouter()
  return (
    <MediaRail
      title="Recently added"
      action={<SectionLink label="Library" onPress={() => router.navigate(libraryHref)} />}
      items={cards}
      keyOf={(card) => card.key}
      render={(card) => (
        <PosterTile
          title={card.title}
          subtitle={card.meta}
          poster={card.poster}
          kind={card.kind}
          status={card.status}
          onPress={() => router.push(card.href)}
        />
      )}
    />
  )
}

function Mark({ tone }: { tone: AttentionItem['tone'] }) {
  return (
    <View style={[styles.mark, tone === 'destructive' ? styles.markDanger : styles.markSignal]}>
      <Icon ios="exclamationmark.triangle.fill" android="warning" size={16} tone={tone} />
    </View>
  )
}

export function Attention({ items }: { items: AttentionItem[] }) {
  const router = useRouter()
  return (
    <Section title="Needs attention">
      <List>
        {items.map((item) => (
          <ListRow
            key={item.key}
            title={item.title}
            subtitle={
              item.releaseHref ? (
                <View style={styles.attentionBody}>
                  <Text variant="label" tone="mutedForeground">
                    {item.detail}
                  </Text>
                  <View style={styles.attentionAction}>
                    <Button
                      label="Choose another release"
                      accessibilityLabel={`Choose another release for ${item.title}`}
                      variant="outline"
                      size="sm"
                      icon={<Icon ios="magnifyingglass" android="search" size={14} tone="foreground" />}
                      onPress={(event) => {
                        event.stopPropagation()
                        router.push(item.releaseHref!)
                      }}
                    />
                  </View>
                </View>
              ) : (
                item.detail
              )
            }
            wrap
            leading={item.kind ? <Poster src={item.poster} title={item.title} kind={item.kind} width={38} /> : <Mark tone={item.tone} />}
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
              leading={transfer.kind ? <Poster src={transfer.poster} title={transfer.title} kind={transfer.kind} width={38} /> : <DownloadMark />}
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

// Visual upcoming poster rail, highlighting Today in signal orange, mirroring Constellarr web.
export function ComingUp({ rows }: { rows: UpcomingRow[] }) {
  const router = useRouter()
  return (
    <MediaRail
      title="Coming up"
      action={<SectionLink label="Calendar" href={calendarHref} />}
      items={rows}
      keyOf={(row) => row.key}
      render={(row) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${row.title}, ${row.detail}`}
          disabled={!row.href}
          onPress={row.href ? () => router.push(row.href!) : undefined}
          style={({ pressed }) => [styles.upcomingCard, pressed && row.href && styles.cardPressed]}>
          <View style={styles.upcomingArt}>
            <Poster src={row.poster} title={row.title} kind={row.kind} width={upcomingWidth} rounded={radius.lg} />
            <View pointerEvents="none" style={styles.dayOverlay}>
              <GlassPill>
                <Text variant="caption" tone={row.isToday ? 'signal' : 'foreground'} style={styles.dayBadgeText}>
                  {row.day}
                </Text>
              </GlassPill>
            </View>
          </View>
          <Text variant="label" numberOfLines={1} style={styles.upcomingTitle}>
            {row.title}
          </Text>
          <Text variant="caption" tone="faintForeground" numberOfLines={1}>
            {row.what}
          </Text>
        </Pressable>
      )}
    />
  )
}

export function YourRequests({ requests }: { requests: MediaRequest[] }) {
  return (
    <Section title="Your requests" action={{ label: 'See all', href: routes.requests }}>
      <List>
        {requests.map((request) => (
          <ListRow
            key={request.id}
            title={request.title}
            subtitle={<StatusLabel status={requestState(request, false)} />}
            leading={<Poster src={request.poster} title={request.title} kind={request.mediaType} width={38} />}
            href={routes.request(request.id)}
            chevron
          />
        ))}
      </List>
    </Section>
  )
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  heroPrimary: { flex: 1 },
  watchCard: {
    width: watchCardWidth,
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    boxShadow: '0 10px 24px rgba(0, 0, 0, 0.45)',
  },
  watchBlur: { opacity: 0.62, transform: [{ scale: 1.2 }] },
  watchScrim: { backgroundImage: 'linear-gradient(90deg, rgba(10,10,11,0.36) 0%, rgba(10,10,11,0.80) 56%, rgba(10,10,11,0.92) 100%)' },
  watchBody: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  watchInfo: { flex: 1, minWidth: 0, gap: 3 },
  watchTitle: { fontWeight: '700' },
  playPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watchProgress: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  cardPressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
  mark: { width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  markDanger: { backgroundColor: 'rgba(255,69,58,0.14)' },
  markSignal: { backgroundColor: 'rgba(255,159,10,0.14)' },
  attentionBody: { gap: space.xs + 2 },
  attentionAction: { alignSelf: 'flex-start', paddingTop: space.xs },
  download: { backgroundColor: colors.raised },
  transfer: { gap: space.xs + 2, paddingTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  status: { flexShrink: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  figures: { flexShrink: 0, marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  upcomingCard: { width: upcomingWidth, gap: space.xs },
  upcomingArt: { position: 'relative' },
  dayOverlay: { position: 'absolute', top: 6, left: 6, right: 6, flexDirection: 'row' },
  dayBadgeText: { fontWeight: '700' },
  upcomingTitle: { fontWeight: '600', marginTop: 2 },
})
