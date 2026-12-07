import type { ComponentProps } from 'react'
import Animated, { useReducedMotion } from 'react-native-reanimated'

const pulse = {
  animationName: { from: { opacity: 1 }, to: { opacity: 0.35 } },
  animationDuration: '900ms',
  animationIterationCount: 'infinite',
  animationDirection: 'alternate',
  animationTimingFunction: 'ease-in-out',
} as const

// A view that breathes while something is live or loading; still when the system asks for reduced motion.
export function Pulse({ style, ...props }: ComponentProps<typeof Animated.View>) {
  const reduced = useReducedMotion()
  return <Animated.View {...props} style={[style, !reduced && pulse]} />
}
