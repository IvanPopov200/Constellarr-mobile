import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import type { ExploreCard } from '@/api/discovery'
import { cardKey, leading, streamingServices, type StreamingRow } from '@/features/explore/explore-model'
import { CardTile, cardHref, Rail } from '@/features/explore/rail'
import { RequestButton } from '@/features/explore/request-button'
import { canRequest, cardStatus } from '@/features/explore/state'
import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { BackdropArtwork, ChipRow, MediaRail } from '@/ui/cinematic'
import { usePageSize } from '@/ui/page'
import { posterGrid } from '@/ui/poster'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

const cardMeta = (card: ExploreCard) => [card.year ? String(card.year) : null, card.mediaType === 'movie' ? 'Movie' : 'Series', card.genres?.[0], card.rating > 0 && `★ ${card.rating.toFixed(1)}`].filter(Boolean).join(' · ')

// One title in a frame of its own, with the way to get it beside its name.
export function FeatureCard({ card }: { card: ExploreCard }) {
  const router = useRouter()
  const { can } = useSession()
  const screen = usePageSize()
  const width = screen.width - space.lg * 2
  const status = cardStatus(card)
  const open = () => router.push(cardHref(card))
  return (
    <View style={styles.feature}>
      <Pressable accessibilityRole="button" accessibilityLabel={[card.title, cardMeta(card), status?.label].filter(Boolean).join(', ')} onPress={open} style={({ pressed }) => pressed && styles.pressed}>
        <View style={{ height: Math.round(Math.min(360, screen.height * 0.5, width * 0.6)) }}>
          <BackdropArtwork backdrop={card.backdrop} poster={card.poster} width={width} scrim="card" />
        </View>
      </Pressable>
      <View style={styles.featureFoot}>
        <View style={styles.featureText}>
          <Text variant="heading" numberOfLines={2}>
            {card.title}
          </Text>
          {status ? (
            <StatusLabel status={status} />
          ) : (
            <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.meta}>
              {cardMeta(card)}
            </Text>
          )}
        </View>
        {!card.libraryId && canRequest(card, can) ? <RequestButton card={card} compact /> : <Button label="Open" accessibilityLabel={`Open ${card.title}`} size="sm" variant="outline" onPress={open} />}
      </View>
    </View>
  )
}

export function LandscapeRail({ title, cards }: { title: string; cards: ExploreCard[] }) {
  const router = useRouter()
  const { width } = usePageSize()
  const cardWidth = Math.min(280, Math.max(212, Math.round(width * 0.62)))
  return (
    <MediaRail
      title={title}
      items={cards}
      keyOf={cardKey}
      render={(card) => {
        const note = cardStatus(card)?.label ?? cardMeta(card)
        return (
          <Pressable accessibilityRole="button" accessibilityLabel={`${card.title}, ${note}`} onPress={() => router.push(cardHref(card))} style={({ pressed }) => [{ width: cardWidth }, pressed && styles.pressed]}>
            <View style={[styles.still, { height: Math.round((cardWidth * 9) / 16) }]}>
              <BackdropArtwork backdrop={card.backdrop} poster={card.poster} width={cardWidth} scrim="none" />
            </View>
            <Text variant="label" numberOfLines={1} style={styles.stillTitle}>
              {card.title}
            </Text>
            <Text variant="label" tone="mutedForeground" numberOfLines={1}>
              {note}
            </Text>
          </Pressable>
        )
      }}
    />
  )
}

// One service's list at a time.
export function StreamingHub({ rows }: { rows: StreamingRow[] }) {
  const [chosen, setChosen] = useState('')
  const active = rows.find((row) => row.id === chosen) ?? rows[0]
  if (!active) return null
  return (
    <View style={styles.hub}>
      <SectionHeader title="Top on streaming" />
      {rows.length > 1 && <ChipRow options={rows.map((row) => ({ value: row.id as string, label: streamingServices[row.id] }))} value={active.id} onChange={setChosen} />}
      <Rail key={active.id} row={{ ...active, title: '' }} />
    </View>
  )
}

export function FilteredGrid({ cards }: { cards: ExploreCard[] }) {
  const { width, gap } = posterGrid(usePageSize().width)
  const lead = leading(cards)
  return (
    <>
      {lead?.backdrop ? <FeatureCard card={lead} /> : null}
      <View style={[styles.grid, { columnGap: gap }]}>
        {cards.map((card) => (
          <CardTile key={cardKey(card)} card={card} width={width} />
        ))}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  feature: { borderRadius: radius.xxl, overflow: 'hidden', backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong },
  featureFoot: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, paddingTop: 0 },
  featureText: { flex: 1, minWidth: 0, gap: 3 },
  meta: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  still: { borderRadius: radius.lg + 2, overflow: 'hidden' },
  stillTitle: { fontSize: 13, lineHeight: 18, fontWeight: '500', paddingTop: space.sm },
  hub: { gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg },
  pressed: { opacity: 0.84, transform: [{ scale: 0.98 }] },
})
