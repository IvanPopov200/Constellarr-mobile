import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Text } from '@/ui/text'

type Action = { label: string; onPress: () => void }

// Every state the player stops in: a sentence, what to do next, and always a way out. The first action is the primary one.
export function Notice({ title, note, busy, actions, style }: { title: string; note?: string; busy?: boolean; actions: Action[]; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.notice, style]}>
      {busy ? <ActivityIndicator color={colors.foreground} /> : null}
      <Text variant="heading" style={styles.center}>
        {title}
      </Text>
      {note ? (
        <Text tone="mutedForeground" style={styles.center}>
          {note}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {actions.map(({ label, onPress }, index) => (
          <Button key={label} label={label} variant={index === 0 && actions.length > 1 ? 'primary' : 'outline'} onPress={onPress} />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  notice: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  center: { textAlign: 'center', maxWidth: 480 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm, marginTop: space.sm },
})
