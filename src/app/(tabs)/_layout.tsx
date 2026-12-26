import { NativeTabs } from 'expo-router/native-tabs'
import { useEffect, useState } from 'react'

import { MusicAccessory, usesAccessory } from '@/features/music/mini-player'
import { useMusicQueued } from '@/player'
import { colors } from '@/theme/tokens'
import { useNeedsYou } from '@/ui/needs-you'

// A badge that arrives while iOS 26 is still laying out a new tab bar can leave the other tabs' labels cut short.
function useSettledBar() {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 1500)
    return () => clearTimeout(timer)
  }, [])
  return settled
}

// Five destinations: four to watch and listen, and Activity for everything the server is doing (downloads, requests, calendar).
export default function TabsLayout() {
  const queued = useMusicQueued()
  const { count } = useNeedsYou().waiting
  const settled = useSettledBar()
  return (
    <NativeTabs backgroundColor={colors.background} tintColor={colors.foreground} indicatorColor={colors.accent} labelVisibilityMode="labeled" badgeBackgroundColor={colors.signal} badgeTextColor={colors.primaryForeground} labelStyle={{ color: colors.mutedForeground }}>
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
        {settled && count > 0 ? <NativeTabs.Trigger.Badge>{count > 99 ? '99+' : String(count)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
