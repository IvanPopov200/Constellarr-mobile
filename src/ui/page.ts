import { useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

// The room a page in a tab has: the window without the sides a camera cut-out takes from a phone on its side, which the tab
// layout leaves empty.
export function usePageSize() {
  const { width, height } = useWindowDimensions()
  const { left, right } = useSafeAreaInsets()
  return { width: width - left - right, height }
}
