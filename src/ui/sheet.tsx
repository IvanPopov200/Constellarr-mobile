import type { ComponentProps, ReactNode } from 'react'
import { useRouter, type Stack } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, space } from '@/theme/tokens'
import { ListSurface } from '@/ui/list'
import { RoundButton } from '@/ui/round-button'
import { Text } from '@/ui/text'

// A route that rises over the page it came from, opened far enough to show what it holds.
export const sheetOptions: ComponentProps<typeof Stack.Screen>['options'] = {
  presentation: 'formSheet',
  sheetAllowedDetents: [0.68, 1],
  sheetGrabberVisible: true,
  sheetCornerRadius: 30,
  contentStyle: { backgroundColor: colors.raised },
}

export function Sheet({ title, note, leading, children }: { title: string; note?: string; leading?: ReactNode; children: ReactNode }) {
  const router = useRouter()
  const { bottom } = useSafeAreaInsets()
  return (
    <ListSurface value={colors.secondary}>
      <ScrollView style={styles.sheet} contentContainerStyle={[styles.content, { paddingBottom: bottom + space.xl }]} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        <View style={styles.header}>
          {leading}
          <View style={styles.titles}>
            <Text variant="heading" accessibilityRole="header" numberOfLines={2}>
              {title}
            </Text>
            {note ? (
              <Text variant="label" tone="mutedForeground" numberOfLines={2}>
                {note}
              </Text>
            ) : null}
          </View>
          <RoundButton label="Close" ios="xmark" android="close" onPress={() => router.back()} />
        </View>
        {children}
      </ScrollView>
    </ListSurface>
  )
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.raised },
  content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  titles: { flex: 1, minWidth: 0, gap: 2 },
})
