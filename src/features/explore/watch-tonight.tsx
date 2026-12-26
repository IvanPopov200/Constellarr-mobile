import { useMutation, useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native'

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
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'
import { bestFile } from '@/ui/title-status'

type Preset = { id: string; label: string; input: TonightInput }

const presets: Preset[] = [
  { id: 'comedy', label: 'Something funny', input: { mood: 'funny, light-hearted comedy' } },
  { id: 'quick', label: 'Under 100 minutes', input: { mood: 'tight, engaging watch', maxMins: 100 } },
  { id: 'gripping', label: 'Gripping', input: { mood: 'tense, gripping thriller or drama' } },
  { id: 'comfort', label: 'Comforting', input: { mood: 'warm, cozy comfort watch' } },
  { id: 'mind', label: 'Mind-bending', input: { mood: 'smart, mind-bending sci-fi or mystery' } },
  { id: 'surprise', label: 'Surprise me', input: { mood: 'great surprise pick' } },
]

function PickCard({ pick, canPlay, wide }: { pick: TonightPick; canPlay: boolean; wide: boolean }) {
  const router = useRouter()
  const href = pick.mediaType === 'movie' ? routes.movie(pick.libraryId) : routes.series(pick.libraryId)
  const meta = [pick.mediaType === 'movie' ? 'Movie' : 'Series', pick.year ? String(pick.year) : null, pick.runtime ? `${pick.runtime}m` : null, pick.rating && pick.rating > 0 ? `★ ${pick.rating.toFixed(1)}` : null].filter(Boolean).join(' · ')

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${pick.title}, ${meta}`} onPress={() => router.push(href)} style={({ pressed }) => [styles.pickCard, wide && styles.pickCardWide, pressed && styles.pressed]}>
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
            <Button label="Play" accessibilityLabel={`Play ${pick.title}`} size="sm" pill icon={<Icon ios="play.fill" android="play_arrow" size={12} tone="primaryForeground" />} onPress={() => router.push(playerHref({ kind: 'movie', id: pick.libraryId }))} />
          )}
          <Button label="Details" variant="outline" size="sm" pill onPress={() => router.push(href)} />
        </View>
      </View>
    </Pressable>
  )
}

// Picks something to watch from the library; shown only when AI is enabled on the server and playable files exist.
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
  const [prompt, setPrompt] = useState<string>()
  const [lastInput, setLastInput] = useState<TonightInput | null>(null)
  const pick = useMutation({ mutationFn: (input: TonightInput) => watchTonight(client, input) })

  if (!hasReady || availability.data !== true) return null

  const canPlay = Boolean(user?.jellyfinId) && !user?.jellyfinRemoved && connection?.minted !== false
  const result = pick.data
  const picks = result?.picks ?? []
  const wide = width >= 760

  const run = (input: TonightInput, presetId = '') => {
    setActivePreset(presetId)
    setLastInput(input)
    pick.mutate(input)
  }
  const describe = () => {
    if (prompt?.trim()) run({ prompt: prompt.trim() })
  }

  return (
    <View style={styles.section}>
      <SectionHeader title="What should I watch tonight?" />
      <View style={styles.presets}>
        {presets.map((preset) => (
          <Chip key={preset.id} label={preset.label} selected={activePreset === preset.id} disabled={pick.isPending} onPress={() => run(preset.input, preset.id)} />
        ))}
        {prompt === undefined && <Chip label="Describe it…" disabled={pick.isPending} onPress={() => setPrompt('')} />}
      </View>

      {prompt !== undefined && (
        <View style={styles.promptRow}>
          <TextInput
            accessibilityLabel="Describe what you feel like watching"
            placeholder="A rainy night, something slow…"
            placeholderTextColor={colors.faintForeground}
            selectionColor={colors.foreground}
            returnKeyType="search"
            autoFocus
            maxLength={200}
            value={prompt}
            onChangeText={setPrompt}
            onSubmitEditing={describe}
            editable={!pick.isPending}
            style={styles.input}
          />
          <Button label="Pick" size="sm" variant="outline" pill busy={pick.isPending} disabled={!prompt.trim()} onPress={describe} />
        </View>
      )}

      {pick.isError ? (
        <Callout tone="warning" title="Could not pick titles" action={lastInput ? <Button label="Try again" size="sm" variant="outline" onPress={() => run(lastInput, activePreset)} /> : undefined}>
          {describeError(pick.error).note}
        </Callout>
      ) : null}

      {pick.isPending ? <SkeletonRows rows={3} label="Picking something from your library" /> : null}

      {!pick.isPending && result && picks.length === 0 ? (
        <Text variant="label" tone="mutedForeground">
          No available titles matched those filters. Try another mood or remove the runtime limit.
        </Text>
      ) : null}

      {!pick.isPending && result && picks.length > 0 ? (
        <>
          <View style={[styles.picks, wide && styles.picksWide]}>
            {picks.map((item) => (
              <PickCard key={`${item.mediaType}-${item.libraryId}`} pick={item} canPlay={canPlay} wide={wide} />
            ))}
          </View>
          <Text variant="label" tone="mutedForeground">
            {`Picked from ${result.poolSize} ${result.unwatchedOnly ? 'unwatched' : 'available'} ${result.poolSize === 1 ? 'title' : 'titles'} in your library.`}
          </Text>
        </>
      ) : null}
    </View>
  )
}

function Chip({ label, selected = false, disabled, onPress }: { label: string; selected?: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed, disabled && !selected && styles.disabled]}>
      <Text variant="label" tone={selected ? 'primaryForeground' : 'foreground'} style={styles.chipLabel}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { minHeight: 40, paddingHorizontal: space.lg, borderRadius: radius.full, borderWidth: 1, borderColor: colors.borderStrong, justifyContent: 'center' },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipLabel: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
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
    backgroundColor: colors.card,
    borderRadius: radius.xl,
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
