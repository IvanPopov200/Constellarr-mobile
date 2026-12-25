import { Image } from 'expo-image'
import { useState } from 'react'
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native'

import { ApiError } from '@/api/client'
import { needs } from '@/api/jellyfin'
import type { Account } from '@/player/account'
import { useAccount, useFavourite, useToggleFavourite } from '@/player'
import { colors, type ColorToken } from '@/theme/tokens'
import { notify } from '@/ui/confirm'
import { Icon } from '@/ui/icon'
import { JellyfinPassword } from '@/ui/jellyfin-password'

// Turns a song's or album's favourite on or off. A refusal is told in an alert, after the heart has gone back; the Jellyfin
// password step opens as a sheet, problem, and tries the press again once Constellarr has it, for the account the press was
// made for and only while that account lasts. A heart inside another sheet passes beforeAsking, which closes that sheet and
// then asks, since iOS shows no sheet over a sheet.
export function useFavouriteToggle() {
  const toggleFavourite = useToggleFavourite()
  const current = useAccount()
  const [password, setPassword] = useState<{ note: string; account: Account; retry: () => void }>()
  const press = (itemId: string, account: Account, beforeAsking: (ask: () => void) => void): void =>
    void toggleFavourite(itemId, account).catch((error: unknown) => {
      if (account.signal.aborted) return
      if (needs(error, 'passwordRequired')) beforeAsking(() => setPassword({ note: error.message, account, retry: () => press(itemId, account, (ask) => ask()) }))
      else notify('Favourites did not change', error instanceof ApiError ? error.message : 'Jellyfin did not save the change. Try again.')
    })
  const toggle = (itemId: string, beforeAsking = (ask: () => void) => ask()) => {
    const account = current()
    if (account) press(itemId, account, beforeAsking)
  }
  const close = () => setPassword(undefined)
  const problem = password && (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={styles.sheet}>
        <JellyfinPassword
          note={password.note}
          signal={() => password.account.signal}
          onConnected={() => {
            close()
            password.retry()
          }}
          onClose={close}
        />
      </View>
    </Modal>
  )
  return { toggle, problem }
}

// Android's Material Symbols come only as outlines, and a favourite must not look like an empty heart, so its filled one is drawn here.
const filledHeart = { uri: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgLTk2MCA5NjAgOTYwIj48cGF0aCBmaWxsPSIjZmZmIiBkPSJNNDgwLTEyMHEtMTQgMC0yOC41LTVUNDI2LTE0MWwtNjktNjNRMjUxLTMwMSAxNjUuNS0zOTYuNVQ4MC02MDdxMC05NCA2My0xNTd0MTU3LTYzcTUzIDAgMTAwIDIyLjV0ODAgNjEuNXEzMy0zOSA4MC02MS41VDY2MC04MjdxOTQgMCAxNTcgNjN0NjMgMTU3cTAgMTE1LTg1IDIxMVQ2MDItMjAzbC02OCA2MnEtMTEgMTEtMjUuNSAxNnQtMjguNSA1WiIvPjwvc3ZnPg==' }

const Heart = ({ filled, size, tone }: { filled: boolean; size: number; tone: ColorToken }) =>
  filled && Platform.OS === 'android' ? (
    <Image source={filledHeart} tintColor={colors[tone]} style={{ width: size, height: size }} />
  ) : (
    <Icon ios={filled ? 'heart.fill' : 'heart'} android="favorite" size={size} tone={tone} />
  )

// The heart for a Jellyfin song or album, for an album page, Now Playing, or anywhere else. Faint while its state is unknown,
// which a press reads first. onPress replaces its own toggle, for a heart whose password step must open elsewhere.
export function FavouriteButton({ itemId, title, size = 22, onPress }: { itemId: string; title: string; size?: number; onPress?: () => void }) {
  const favourite = useFavourite(itemId)
  const { toggle, problem } = useFavouriteToggle()
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Favourite ${title}`}
        accessibilityState={{ selected: favourite === true }}
        hitSlop={10}
        onPress={onPress ?? (() => toggle(itemId))}
        style={({ pressed }) => pressed && styles.pressed}>
        <Heart filled={favourite === true} size={size} tone={favourite === undefined ? 'faintForeground' : 'foreground'} />
      </Pressable>
      {problem}
    </>
  )
}

// A small mark beside a favourite in a list.
export function FavouriteMark({ itemId }: { itemId: string }) {
  const favourite = useFavourite(itemId)
  return favourite ? (
    <View accessible accessibilityLabel="Favourite">
      <Heart filled size={12} tone="mutedForeground" />
    </View>
  ) : null
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
  sheet: { flex: 1, backgroundColor: colors.background },
})
