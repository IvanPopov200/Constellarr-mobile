import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { space } from '@/theme/tokens'
import { Hero } from '@/ui/hero'
import { Icon } from '@/ui/icon'
import { ProgressBar } from '@/ui/progress'
import { StatusLabel, type Status } from '@/ui/status'
import { Text } from '@/ui/text'

type Fact = string | false | null | undefined

// A title's artwork with its facts, and its state unless it is simply there to play.
export function TitleHero({
  backdrop,
  poster,
  kind,
  title,
  facts,
  rating,
  status,
  progress,
}: {
  backdrop?: string | null
  poster?: string | null
  kind: 'movie' | 'tv'
  title: string
  facts: Fact[]
  rating?: number | null
  status?: Status | null
  progress?: number
}) {
  return (
    <Hero title={title} backdrop={backdrop} poster={poster} kind={kind} height={384}>
      <View style={styles.facts}>
        <Text style={styles.fact}>{facts.filter(Boolean).join(' · ')}</Text>
        {(rating ?? 0) > 0 && (
          <View style={styles.rating} accessible accessibilityLabel={`Rated ${rating!.toFixed(1)} of 10`}>
            <Icon ios="star.fill" android="star" size={12} tone="hueMovies" />
            <Text style={styles.fact}>{rating!.toFixed(1)}</Text>
          </View>
        )}
      </View>
      {status && <StatusLabel status={status} wrap />}
      {progress !== undefined && <ProgressBar percent={progress} label="Download progress" />}
    </Hero>
  )
}

// The story, cut short until it is asked for.
export function Plot({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={text} accessibilityHint={open ? undefined : 'Shows all of it'} onPress={() => setOpen(!open)}>
      <Text numberOfLines={open ? undefined : 4} style={styles.plot}>
        {text}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm },
  fact: { fontSize: 14, lineHeight: 19, color: 'rgba(245,245,247,0.84)', fontVariant: ['tabular-nums'] },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  plot: { color: 'rgba(245,245,247,0.88)', lineHeight: 23 },
})
