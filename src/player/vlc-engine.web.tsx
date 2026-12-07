import { View } from 'react-native'

import type { EngineProps } from '@/player/engine'

// The browser build only exists to look at screens during development; it cannot play video.
export function VlcEngine({ style }: EngineProps) {
  return <View style={style} />
}

VlcEngine.supportsPictureInPicture = () => false
