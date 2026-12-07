import { Link } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'

import { coverPath, type Album } from '@/api/music'
import { albumStatus } from '@/features/library/music'
import { space } from '@/theme/tokens'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { StatusLabel, statuses } from '@/ui/status'
import { Text } from '@/ui/text'

// One cover in a grid: title, a secondary line, and the status unless the album is simply downloaded.
export function AlbumTile({ album, subtitle, width }: { album: Album; subtitle: string; width: number }) {
  const status = albumStatus(album)
  return (
    <Link href={routes.album(album.id)} asChild>
      <Pressable accessibilityRole="button" accessibilityLabel={`${album.title}, ${subtitle}, ${status.label}`} style={({ pressed }) => [styles.tile, { width }, pressed && styles.pressed]}>
        <Poster src={coverPath(album)} title={album.title} kind="music" width={width} />
        <View style={styles.text}>
          <Text variant="label" numberOfLines={1} style={styles.title}>
            {album.title}
          </Text>
          <Text variant="label" tone="mutedForeground" numberOfLines={1}>
            {subtitle}
          </Text>
          {status !== statuses.downloaded && <StatusLabel status={status} />}
        </View>
      </Pressable>
    </Link>
  )
}

const styles = StyleSheet.create({
  tile: { gap: space.sm },
  pressed: { opacity: 0.7 },
  text: { gap: 2 },
  title: { fontSize: 13, fontWeight: '500' },
})
