import { ActivityIndicator, Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Icon } from '@/ui/icon'

type Props = Omit<TextInputProps, 'value' | 'onChangeText' | 'style'> & { value: string; onChangeText: (text: string) => void; busy?: boolean }

// A search field inside content, such as in a sheet. A screen's own search belongs in the native header (<Stack.SearchBar>).
export function SearchInput({ value, onChangeText, busy = false, placeholder = 'Search', ...props }: Props) {
  return (
    <View style={styles.field}>
      <Icon ios="magnifyingglass" android="search" tone="faintForeground" />
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={colors.faintForeground}
        selectionColor={colors.foreground}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        {...props}
        value={value}
        onChangeText={onChangeText}
        style={styles.input}
      />
      {busy && <ActivityIndicator size="small" color={colors.mutedForeground} />}
      {value !== '' && (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={12} onPress={() => onChangeText('')}>
          <Icon ios="xmark.circle.fill" android="cancel" tone="faintForeground" />
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.lg, backgroundColor: colors.secondary },
  input: { flex: 1, color: colors.foreground, fontSize: 16, paddingVertical: space.sm },
})
