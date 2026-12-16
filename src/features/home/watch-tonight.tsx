import { useMutation, useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native'

import type { Movie } from '@/api/movies'
import { tonightAvailable, watchTonight, type TonightInput, type TonightPick } from '@/api/recommendations'
import type { Series } from '@/api/tv'
import { playerHref } from '@/player'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { describeError } from '@/ui/errors'
import { Icon } from '@/ui/icon'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'
import { bestFile } from '@/ui/title-status'

type Preset = { id: string; label: string; input: TonightInput }

const presets: Preset[] = [
  { id: 'surprise', label: 'Surprise me', input: { mood: 'great surprise pick' } },
  { id: 'quick', label: 'Quick (<100m)', input: { mood: 'tight, engaging watch', maxMins: 100 } },
  { id: 'under2h', label: 'Under 2h', input: { mood: 'engaging watch', maxMins: 120 } },
  { id: 'gripping', label: 'Gripping', input: { mood: 'tense, gripping thriller or drama' } },
  { id: 'comfort', label: 'Comfort', input: { mood: 'warm, cozy comfort watch' } },
  { id: 'mind', label: 'Mind-bending', input: { mood: 'smart, mind-bending sci-fi or mystery' } },
  { id: 'comedy', label: 'Comedy', input: { mood: 'funny, light-hearted comedy' } },
]

function PickCard({ pick, canPlay, wide }: { pick: TonightPick; canPlay: boolean; wide: boolean }) {
  const router = useRouter()
  const href = pick.mediaType === 'movie' ? routes.movie(pick.libraryId) : routes.series(pick.libraryId)
  const meta = [
    pick.mediaType === 'movie' ? 'Movie' : 'Series',
    pick.year ? String(pick.year) : null,
    pick.runtime ? `${pick.runtime}m` : null,
    pick.rating && pick.rating > 0 ? `★ ${pick.rating.toFixed(1)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${pick.title}, ${meta}`}
      onPress={() => router.push(href)}
      style={({ pressed }) => [styles.pickCard, wide && styles.pickCardWide, pressed && styles.pressed]}>
      <Poster src={pick.poster} title={pick.title} kind={pick.mediaType} width={64} rounded={radius.md} />
      <View style={styles.pickInfo}>
        <Text variant="section" numberOfLines={2}>
          {pick.title}
        </Text>
        {meta ? (
          <Text variant="caption" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
            {meta}
          </Text>
        ) : null}
        {pick.reason ? (
          <Text variant="label" numberOfLines={3} style={styles.reason}>
            {pick.reason}
          </Text>
        ) : null}
        <View style={styles.pickActions}>
          {canPlay && pick.mediaType === 'movie' && (
            <Button
              label="Play"
              accessibilityLabel={`Play ${pick.title}`}
              size="sm"
              pill
              icon={<Icon ios="play.fill" android="play_arrow" size={12} tone="primaryForeground" />}
              onPress={() => router.push(playerHref({ kind: 'movie', id: pick.libraryId }))}
            />
          )}
          <Button label="Details" variant="outline" size="sm" pill onPress={() => router.push(href)} />
        </View>
      </View>
    </Pressable>
  )
}

// On-demand library picker on Home; renders only when AI is enabled on the server and playable files exist.
export function WatchTonight({ movies, series }: { movies: Movie[]; series: Series[] }) {
  const client = useApi()
  const { user, connection } = useSession()
  const { width } = useWindowDimensions()
  const hasReady = movies.some((movie) => bestFile(movie.files) !== null) || series.some((show) => show.downloaded > 0)
  const availability = useQuery({
    queryKey: ['recommendations', 'ai-status', user?.id],
    queryFn: ({ signal }) => tonightAvailable(client, signal),
    enabled: hasReady,
  })
  const [activePreset, setActivePreset] = useState('')
  const [prompt, setPrompt] = useState('')
  const [lastInput, setLastInput] = useState<TonightInput | null>(null)
  const pick = useMutation({ mutationFn: (input: TonightInput) => watchTonight(client, input) })

  if (!hasReady || availability.data !== true) return null

  const jellyfinLinked = Boolean(user?.jellyfinId) && !user?.jellyfinRemoved
  const canPlay = jellyfinLinked && connection?.minted !== false
  const result = pick.data
  const picks = result?.picks ?? []
  const wide = width >= 760

  const run = (input: TonightInput, presetId = '') => {
    setActivePreset(presetId)
    setLastInput(input)
    pick.mutate(input)
  }

  const submitPrompt = () => {
    const trimmed = prompt.trim()
    if (!trimmed) run(presets[0].input, presets[0].id)
    else run({ prompt: trimmed })
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.heading}>
          <View style={styles.eyebrowRow}>
            <Icon ios="sparkles" android="auto_awesome" size={13} tone="signal" />
            <Text variant="caption" tone="signal" style={styles.eyebrowText}>
              Watch tonight
            </Text>
          </View>
          <Text variant="heading">What should I watch tonight?</Text>
          <Text variant="label" tone="mutedForeground">
            {result
              ? `Picked from ${result.poolSize} ${result.unwatchedOnly ? 'unwatched' : 'available'} ${result.poolSize === 1 ? 'title' : 'titles'} in your library.`
              : jellyfinLinked
                ? 'Choose a mood to pick from unwatched movies and series ready on your server.'
                : 'Choose a mood to pick from movies and series ready on your server.'}
          </Text>
        </View>
        {lastInput ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pick again"
            disabled={pick.isPending}
            hitSlop={8}
            onPress={() => run(lastInput, activePreset)}
            style={({ pressed }) => [styles.againPill, pressed && styles.pressed, pick.isPending && styles.disabled]}>
            <Icon ios="arrow.clockwise" android="refresh" size={12} tone="foreground" />
            <Text variant="caption" tone="foreground" style={styles.againLabel}>
              Pick again
            </Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.presetsBleed} contentContainerStyle={styles.presets}>
        {presets.map((preset) => {
          const selected = activePreset === preset.id
          return (
            <Pressable
              key={preset.id}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: pick.isPending }}
              disabled={pick.isPending}
              onPress={() => run(preset.input, preset.id)}
              style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed, pick.isPending && styles.disabled]}>
              <Text variant="label" tone={selected ? 'primaryForeground' : 'foreground'} style={styles.chipLabel}>
                {preset.label}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>

      <View style={styles.promptRow}>
        <TextInput
          accessibilityLabel="Describe what you feel like watching"
          placeholder="Or describe a vibe…"
          placeholderTextColor={colors.faintForeground}
          selectionColor={colors.foreground}
          returnKeyType="search"
          maxLength={200}
          value={prompt}
          onChangeText={setPrompt}
          onSubmitEditing={submitPrompt}
          editable={!pick.isPending}
          style={styles.input}
        />
        <Button label="Pick" size="sm" variant="outline" pill busy={pick.isPending} onPress={submitPrompt} />
      </View>

      {pick.isError ? (
        <Callout
          tone="warning"
          title="Could not pick titles"
          action={lastInput ? <Button label="Try again" size="sm" variant="outline" onPress={() => run(lastInput, activePreset)} /> : undefined}>
          {describeError(pick.error).note}
        </Callout>
      ) : null}

      {pick.isPending ? <SkeletonRows rows={3} label="Picking something from your library" /> : null}

      {!pick.isPending && result && picks.length === 0 ? (
        <Text variant="label" tone="mutedForeground">
          No available titles matched those filters. Try another mood or remove the runtime limit.
        </Text>
      ) : null}

      {!pick.isPending && picks.length > 0 ? (
        <View style={[styles.picks, wide && styles.picksWide]}>
          {picks.map((item) => (
            <PickCard key={`${item.mediaType}-${item.libraryId}`} pick={item} canPlay={canPlay} wide={wide} />
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    padding: space.lg,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.md },
  heading: { flex: 1, gap: 3 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  eyebrowText: { fontWeight: '700' },
  againPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 30,
    paddingHorizontal: space.md,
    borderRadius: radius.full,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  againLabel: { fontWeight: '600' },
  presetsBleed: { marginHorizontal: -space.lg },
  presets: { paddingHorizontal: space.lg, gap: space.sm },
  chip: {
    minHeight: 34,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.full,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipLabel: { fontWeight: '600' },
  promptRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  input: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: space.md,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.input,
    backgroundColor: colors.inset,
    color: colors.foreground,
    fontSize: 14,
  },
  picks: { gap: space.sm },
  picksWide: { flexDirection: 'row' },
  pickCard: {
    flexDirection: 'row',
    gap: space.md,
    backgroundColor: colors.inset,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.md,
    alignItems: 'flex-start',
  },
  pickCardWide: { flex: 1 },
  pickInfo: { flex: 1, minWidth: 0, gap: space.xs },
  reason: { color: 'rgba(245,245,247,0.82)', lineHeight: 17 },
  pickActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  figures: { fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.45 },
})
