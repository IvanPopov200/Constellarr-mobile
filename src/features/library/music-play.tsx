import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Modal, StyleSheet, View } from 'react-native'

import { ApiError } from '@/api/client'
import { needs } from '@/api/jellyfin'
import { playbackNote, usePlaybackSupported } from '@/features/library/queries'
import { useAccount, useMusic, type Song, type Songs } from '@/player'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { FavouriteButton, useFavouriteToggle } from '@/ui/favourite-button'
import { Icon } from '@/ui/icon'
import { JellyfinPassword } from '@/ui/jellyfin-password'
import { Menu, type MenuItem } from '@/ui/menu'
import { Text } from '@/ui/text'

// One music action at a time on a page: which control is busy, and the failure with its way forward, the Jellyfin password
// step included, which retries the action once Constellarr has the password. Each press is an attempt that ends when the page
// goes, the account it was made for ends, or the person closes or dismisses its password step; its work gets the attempt's
// signal, and only a living attempt retries, so a Play still looking up its songs, or a password answered after Close, starts
// nothing for anyone.
export function useMusicActions() {
  const account = useAccount()
  const page = useRef<AbortController>(null)
  useEffect(() => {
    const open = new AbortController()
    page.current = open
    return () => open.abort()
  }, [])
  const [pending, setPending] = useState<string>()
  const [failure, setFailure] = useState<{ error: unknown; attempt: AbortController; retry: () => void }>()
  // Only the latest press shows its spinner and its failure; an older one that ends later changes neither.
  const latest = useRef(0)
  const life = () => {
    const attempt = new AbortController()
    for (const signal of [page.current?.signal, account()?.signal]) {
      if (signal?.aborted) attempt.abort()
      signal?.addEventListener('abort', () => attempt.abort(), { once: true })
    }
    return attempt
  }
  const run = async (key: string, work: (signal: AbortSignal) => Promise<unknown>) => {
    const press = ++latest.current
    const attempt = life()
    setPending(key)
    setFailure(undefined)
    try {
      await work(attempt.signal)
    } catch (error) {
      if (press === latest.current) setFailure({ error, attempt, retry: () => void (attempt.signal.aborted || run(key, work)) })
    } finally {
      if (press === latest.current) setPending(undefined)
    }
  }
  const dismiss = () => {
    failure?.attempt.abort()
    setFailure(undefined)
  }
  const problem = !failure ? null : needs(failure.error, 'passwordRequired') ? (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}>
      <View style={styles.sheet}>
        <JellyfinPassword
          note={failure.error.message}
          signal={() => failure.attempt.signal}
          onConnected={() => {
            setFailure(undefined)
            failure.retry()
          }}
          onClose={dismiss}
        />
      </View>
    </Modal>
  ) : (
    <Callout tone="danger" title="The music did not start" action={<Button label="Try again" size="sm" variant="outline" onPress={failure.retry} />}>
      {failure.error instanceof ApiError ? failure.error.message : 'Something went wrong while getting the music ready.'}
    </Callout>
  )
  return { pending, run, problem }
}

export type MusicActions = ReturnType<typeof useMusicActions>

// Play in order and Shuffle over songs loaded on press; the queue holds the start from the press, so a later press wins. A
// server that cannot stream, or an account that may not, gets them disabled with the reason, as film pages do.
// accessory sits at the end of the buttons' row, such as the album's heart.
export function PlayControls({ title, actions, songs, note, accessory }: { title: string; actions: MusicActions; songs: Songs; note?: string; accessory?: ReactNode }) {
  const music = useMusic()
  const supported = usePlaybackSupported('music')
  const start = (shuffle: boolean) => actions.run(shuffle ? 'shuffle' : 'play', (signal) => music.play(songs, { shuffle, signal }))
  const unavailable = supported !== 'supported'
  return (
    <View style={styles.controls}>
      <View style={styles.buttons}>
        <View style={styles.button}>
          <Button
            label="Play"
            accessibilityLabel={`Play ${title}`}
            icon={<Icon ios="play.fill" android="play_arrow" size={15} tone="primaryForeground" />}
            busy={supported === undefined || actions.pending === 'play'}
            disabled={unavailable}
            onPress={() => void start(false)}
          />
        </View>
        <View style={styles.button}>
          <Button
            label="Shuffle"
            accessibilityLabel={`Shuffle ${title}`}
            variant="outline"
            icon={<Icon ios="shuffle" android="shuffle" size={15} />}
            busy={actions.pending === 'shuffle'}
            disabled={unavailable}
            onPress={() => void start(true)}
          />
        </View>
        {accessory}
      </View>
      {supported && supported !== 'supported' ? (
        <Text variant="label" tone="mutedForeground">
          {playbackNote(supported, 'music')}
        </Text>
      ) : note && !actions.problem ? (
        <Text variant="label" tone="mutedForeground">
          {note}
        </Text>
      ) : null}
      {actions.problem}
    </View>
  )
}

// A song's menu, the same wherever it is listed, with its heart beside the title; more adds what only that place offers. The
// heart's password step opens from here, after the menu has closed.
export function SongMenu({ song, actions, more = [] }: { song: Song; actions: MusicActions; more?: MenuItem[] }) {
  const music = useMusic()
  const { toggle, problem } = useFavouriteToggle()
  return (
    <>
      <Menu
        title={song.title}
        action={(close) => <FavouriteButton itemId={song.itemId} title={song.title} onPress={() => toggle(song.itemId, close)} />}
        items={[
          { label: 'Play next', onPress: () => void actions.run(song.key, () => music.playNext([song])) },
          { label: 'Add to queue', onPress: () => void actions.run(song.key, () => music.addToQueue([song])) },
          ...more,
        ]}
      />
      {problem}
    </>
  )
}

const styles = StyleSheet.create({
  controls: { gap: space.sm },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  button: { flex: 1 },
  sheet: { flex: 1, backgroundColor: colors.background },
})
