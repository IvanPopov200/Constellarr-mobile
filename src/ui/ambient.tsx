import { Image } from 'expo-image'
import { StyleSheet, View } from 'react-native'

import { useApi } from '@/session/session'
import { space } from '@/theme/tokens'
import { artworkSource } from '@/ui/poster'
import { useBleed } from '@/ui/screen'

// Light goes on above a page pulled down.
const above = 260

// The light a cover throws on the page behind it: height reaches that far down from the top of a scrolling page and moves with
// it; without one it fills its parent. It comes first among its siblings, which then draw over it.
export function Ambient({ cover, height }: { cover: string | null | undefined; height?: number }) {
  const { authorized } = useApi()
  const source = artworkSource(authorized, cover, 96)
  const bleed = useBleed()
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={height === undefined ? StyleSheet.absoluteFill : [styles.top, { height: height + above }, bleed]}>
      {source && <Image source={source} style={[StyleSheet.absoluteFill, styles.light]} contentFit="cover" blurRadius={24} transition={420} />}
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
    </View>
  )
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: -above, left: 0, right: 0, marginBottom: -space.xl, overflow: 'hidden' },
  light: { opacity: 0.75, transform: [{ scale: 1.3 }] },
  shade: { backgroundImage: 'linear-gradient(180deg, rgba(10,10,11,0.25) 0%, rgba(10,10,11,0.6) 58%, #0a0a0b 100%)' },
})
