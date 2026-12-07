import { Image } from 'expo-image'
import { useState } from 'react'
import { PixelRatio, StyleSheet, View } from 'react-native'

import type { ApiClient } from '@/api/client'
import { useApi } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

export type MediaKind = 'movie' | 'tv' | 'music'

const hues: Record<MediaKind, string> = { movie: colors.hueMovies, tv: colors.hueTv, music: colors.hueMusic }

// Server artwork ("/api/v1/…") goes with the token and asks for a thumbnail at the rendered pixel width,
// which the server snaps to a cached 96/192/384 px copy; anything else is fetched as-is, without credentials.
// Wider requests are capped because the server answers them with the original (backlog #27 asks for larger sizes).
const largestThumbnail = 384

export function artworkSource(authorized: ApiClient['authorized'], src: string | null | undefined, pixels: number) {
  if (!src) return null
  if (src.startsWith('/api/v1/')) return authorized(`${src.slice('/api/v1'.length)}${src.includes('?') ? '&' : '?'}w=${Math.min(largestThumbnail, Math.ceil(pixels))}`)
  return /^https?:\/\//.test(src) ? { uri: src } : null
}

// Columns and cell width for a poster grid filling the screen width inside the standard 16px gutters.
export function posterGrid(screenWidth: number, gap: number = space.md) {
  const available = screenWidth - space.lg * 2
  const columns = Math.max(3, Math.floor((available + gap) / (110 + gap)))
  return { columns, width: Math.floor((available - gap * (columns - 1)) / columns), gap }
}

// width is the rendered width in points and is required, so no slot downloads the original by omission.
export function Poster({ src, title, kind = 'movie', width, square = kind === 'music' }: { src?: string | null; title: string; kind?: MediaKind; width: number; square?: boolean }) {
  const { authorized } = useApi()
  const source = artworkSource(authorized, src, width * PixelRatio.get())
  const [failed, setFailed] = useState<string>()
  const size = { width, height: square ? width : width * 1.5 }
  const font = Math.min(20, Math.max(12, width * 0.11))
  return (
    <View style={[styles.poster, size]} accessibilityLabel={title} accessibilityRole="image">
      {source && failed !== source.uri ? (
        <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} recyclingKey={source.uri} onError={() => setFailed(source.uri)} />
      ) : (
        <View style={[styles.card, width < 72 && styles.compact]}>
          <View style={[styles.dot, { backgroundColor: hues[kind] }]} />
          {width >= 72 && (
            <Text numberOfLines={4} style={[styles.title, { fontSize: font, lineHeight: Math.round(font * 1.15) }]}>
              {title}
            </Text>
          )}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  poster: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.raised },
  card: { flex: 1, padding: '9%', justifyContent: 'space-between' },
  compact: { alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, opacity: 0.8 },
  title: { fontWeight: '600', color: 'rgba(245,245,247,0.8)' },
})
