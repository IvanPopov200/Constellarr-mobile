import { StyleSheet, View, type DimensionValue } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { List } from '@/ui/list'
import { usePageSize } from '@/ui/page'
import { posterGrid } from '@/ui/poster'
import { Pulse } from '@/ui/pulse'

function Bone({ width, height, round = radius.sm }: { width: DimensionValue; height: number; round?: number }) {
  return <Pulse style={{ width, height, borderRadius: round, backgroundColor: colors.secondary }} />
}

// Stands in for a List while it loads, row for row.
export function SkeletonRows({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <View accessible accessibilityLabel={label} accessibilityState={{ busy: true }}>
      <List>
        {Array.from({ length: rows }, (_, index) => (
          <View key={index} style={styles.row}>
            <Bone width={36} height={36} round={radius.md} />
            <View style={styles.lines}>
              <Bone width="40%" height={12} />
              <Bone width="60%" height={10} />
            </View>
          </View>
        ))}
      </List>
    </View>
  )
}

// Stands in for a poster grid laid out by posterGrid(); square for album art.
export function SkeletonPosters({ count = 9, square = false, label = 'Loading' }: { count?: number; square?: boolean; label?: string }) {
  const { columns, width, gap } = posterGrid(usePageSize().width)
  return (
    <View style={[styles.grid, { columnGap: gap }]} accessible accessibilityLabel={label} accessibilityState={{ busy: true }}>
      {Array.from({ length: Math.ceil(count / columns) * columns }, (_, index) => (
        <View key={index} style={[styles.cell, { width }]}>
          <Bone width={width} height={square ? width : width * 1.5} round={radius.md} />
          <Bone width="75%" height={12} />
          <Bone width="35%" height={10} />
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm },
  lines: { flex: 1, gap: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.xl },
  cell: { gap: space.sm },
})
