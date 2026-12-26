import { NativeTabs } from 'expo-router/native-tabs'

import { MusicAccessory, usesAccessory } from '@/features/music/mini-player'
import { useMusicQueued } from '@/player'
import { colors } from '@/theme/tokens'
import { useNeedsYou } from '@/ui/needs-you'

// Five destinations: four to watch and listen, and Activity for everything the server is doing (downloads, requests, calendar).
export default function TabsLayout() {
  const queued = useMusicQueued()
  const waiting = useNeedsYou().waiting.count > 0
  return (
    <NativeTabs backgroundColor={colors.background} tintColor={colors.foreground} badgeBackgroundColor={colors.signal} labelStyle={{ color: colors.mutedForeground }}>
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
        <NativeTabs.Trigger.Icon sf="books.vertical" md="video_library" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(music)">
        <NativeTabs.Trigger.Label>Music</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="music.note" md="music_note" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(activity)">
        <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="waveform.path.ecg" md="vital_signs" />
        {waiting ? <NativeTabs.Trigger.Badge /> : null}
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
