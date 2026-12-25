import { NativeTabs } from 'expo-router/native-tabs'

import { MusicAccessory, usesAccessory } from '@/features/music/mini-player'
import { useMusicQueued } from '@/player'
import { colors } from '@/theme/tokens'

// Five primary destinations: Home, Explore, Library, Downloads, and More (Calendar, Requests, Account).
export default function TabsLayout() {
  const queued = useMusicQueued()
  return (
    <NativeTabs backgroundColor={colors.background} tintColor={colors.foreground} labelStyle={{ color: colors.mutedForeground }}>
      {usesAccessory && queued ? (
        <NativeTabs.BottomAccessory>
          <MusicAccessory />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="house" md="home" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(explore)">
        <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="safari" md="explore" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(library)">
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="square.stack" md="video_library" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(downloads)">
        <NativeTabs.Trigger.Label>Downloads</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="arrow.down.circle" md="download" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(more)">
        <NativeTabs.Trigger.Label>More</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="ellipsis" md="more_horiz" />
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
