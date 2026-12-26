import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { BackdropArtwork } from '@/ui/cinematic'
import { usePageSize } from '@/ui/page'
import { Poster, type MediaKind } from '@/ui/poster'
import { useBleed } from '@/ui/screen'
import { Text } from '@/ui/text'

// The artwork a page starts with, up to the top of the screen, with the title and what follows it at its foot. Until there is a
// wide picture, or without one, the poster stands over its own blur. top holds what floats over the artwork.
// It never fills the screen, so a phone on its side still shows the title.
export function Hero({ title, backdrop, poster, kind, height, top, children }: { title: string; backdrop?: string | null; poster?: string | null; kind: MediaKind; height: number; top?: ReactNode; children?: ReactNode }) {
  const { width, height: screen } = usePageSize()
  return (
    <View style={[styles.hero, { minHeight: Math.round(Math.min(560, screen * 0.82, Math.max(height, (width * height) / 390))) }, useBleed()]}>
      <BackdropArtwork backdrop={backdrop} poster={poster} width={width} />
      {!backdrop && (
        <View style={styles.poster}>
          <Poster src={poster} title={title} kind={kind} width={height * 0.36} elevated rounded={radius.xl} />
        </View>
      )}
      <Text variant="display" accessibilityRole="header" numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.3} style={styles.title}>
        {title}
      </Text>
      {children}
      {top}
    </View>
  )
}

const styles = StyleSheet.create({
  hero: { marginHorizontal: -space.lg, paddingHorizontal: space.lg, justifyContent: 'flex-end', gap: space.xs + 2, overflow: 'hidden', backgroundColor: colors.background },
  poster: { alignItems: 'center', paddingBottom: space.md },
  title: { textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 12 },
})
