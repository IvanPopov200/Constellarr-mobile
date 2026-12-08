import { Image } from 'expo-image'
import { useState } from 'react'
import { PixelRatio, StyleSheet, View } from 'react-native'

import type { ApiClient } from '@/api/client'
import { useApi } from '@/session/session'
import { colors, radius } from '@/theme/tokens'
import { Text } from '@/ui/text'

export type MediaKind = 'movie' | 'tv' | 'music'

const hues: Record<MediaKind, string> = { movie: colors.hueMovies, tv: colors.hueTv, music: colors.hueMusic }
const fallbackWash: Record<MediaKind, string> = {
  movie: 'linear-gradient(155deg, rgba(255,214,10,0.16) 0%, #17171b 52%, #0e0e11 100%)',
  tv: 'linear-gradient(155deg, rgba(100,210,255,0.16) 0%, #17171b 52%, #0e0e11 100%)',
  music: 'linear-gradient(155deg, rgba(48,209,88,0.16) 0%, #17171b 52%, #0e0e11 100%)',
}

// Server artwork ("/api/v1/…") goes with the token and asks for a thumbnail at the rendered pixel width,
// which the server snaps to a cached 96/192/384 px copy; anything else is fetched as-is, without credentials.
// Wider requests to local posters/covers are capped at 384 so they never download unresized originals (backlog #27),
// while /api/v1/tmdb-image/<size>/… URLs are already sized by TMDB (w500/w780/w1280) and served as-is when larger than 384 px.
const largestThumbnail = 384

export function artworkSource(authorized: ApiClient['authorized'], src: string | null | undefined, pixels: number) {
  if (!src) return null
  if (src.startsWith('/api/v1/')) {
    const path = src.slice('/api/v1'.length)
    const width = Math.ceil(pixels)
    if (path.startsWith('/tmdb-image/') && width > largestThumbnail) return authorized(path)
    return authorized(`${path}${path.includes('?') ? '&' : '?'}w=${Math.min(largestThumbnail, width)}`)
  }
  return /^https?:\/\//.test(src) ? { uri: src } : null
}

// Columns and cell width for a poster grid filling the screen width inside the standard 16px gutters.
export function posterGrid(screenWidth: number, gap: number = 12) {
  const available = screenWidth - 32
  const columns = Math.max(3, Math.floor((available + gap) / (110 + gap)))
  return { columns, width: Math.floor((available - gap * (columns - 1)) / columns), gap }
}

// width is the rendered width in points and is required, so no slot downloads the original by omission.
export function Poster({
  src,
  title,
  kind = 'movie',
  width,
  square = kind === 'music',
  elevated = false,
  rounded,
}: {
  src?: string | null
  title: string
  kind?: MediaKind
  width: number
  square?: boolean
  elevated?: boolean
  rounded?: number
}) {
  const { authorized } = useApi()
  const source = artworkSource(authorized, src, width * PixelRatio.get())
  const [failed, setFailed] = useState<string>()
  const borderRadius = rounded ?? (width >= 120 ? radius.lg : radius.md)
  const size = { width, height: square ? width : Math.round(width * 1.5), borderRadius }
  const font = Math.min(20, Math.max(11, width * 0.115))
  return (
    <View style={[styles.poster, size, elevated && styles.elevated]} accessibilityLabel={title} accessibilityRole="image">
      {source && failed !== source.uri ? (
        <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={220} recyclingKey={source.uri} onError={() => setFailed(source.uri)} />
      ) : (
        <View style={[styles.card, { backgroundImage: fallbackWash[kind] }, width < 72 && styles.compact]}>
          <View style={[styles.dot, { backgroundColor: hues[kind] }]} />
          {width >= 72 && (
            <Text numberOfLines={4} style={[styles.title, { fontSize: font, lineHeight: Math.round(font * 1.18) }]}>
              {title}
            </Text>
          )}
        </View>
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.rim, { borderRadius }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  poster: { overflow: 'hidden', backgroundColor: colors.raised },
  elevated: { boxShadow: '0 14px 32px rgba(0, 0, 0, 0.55)' },
  rim: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.13)' },
  card: { flex: 1, padding: '10%', justifyContent: 'space-between' },
  compact: { alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4, opacity: 0.9 },
  title: { fontWeight: '700', letterSpacing: -0.2, color: 'rgba(245,245,247,0.88)' },
})
