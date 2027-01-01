import { useState } from 'react'
import { ActivityIndicator, Switch, View } from 'react-native'

import { useMusic } from '@/player'
import { colors, space } from '@/theme/tokens'
import { confirm } from '@/ui/confirm'
import { formatBytes } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { useLeaveRemoved } from '@/ui/navigation'
import { Text } from '@/ui/text'

import { useErasesFiles } from './queries'
import { torrentCopyNote, useRemoval } from './removal'

type Removal = {
  topic: 'movies' | 'tv' | 'music'
  id: string
  name: string
  // What happens besides the files, in a sentence or two.
  effect: string
  // Bytes on disk; 0 asks nothing about files.
  size: number
  remove: (deleteFiles: boolean) => Promise<unknown>
}

// Takes a title out of the library. Its files stay unless the person also chooses to delete them, which only a server that erases them offers.
export function RemoveTitle({ topic, id, name, effect, size, remove }: Removal) {
  const erases = useErasesFiles()
  const leave = useLeaveRemoved()
  const music = useMusic()
  const [chosen, setChosen] = useState(false)
  const removal = useRemoval(topic, remove)
  const deleteFiles = chosen && erases && size > 0
  const kept = size > 0 ? ' Files on disk are left alone.' : ''

  const queued = topic === 'music' ? music.queue.filter((song) => song.albumId === id || song.artistId === id) : []
  // Songs whose files are gone leave the queue, the playing one last so that what stays goes on from there.
  const unqueue = async () => {
    if (queued.length === music.queue.length) return music.clear()
    for (const song of [...queued].sort((a, b) => Number(a.id === music.current?.id) - Number(b.id === music.current?.id))) await music.remove(song.id)
  }
  const ask = async () => {
    const done = await confirm({
      title: deleteFiles ? `Remove ${name} and delete the files?` : `Remove ${name}?`,
      message: deleteFiles ? `${effect} The files (${formatBytes(size)}) are permanently deleted from disk. This cannot be undone.${queued.length > 0 ? ' The songs leave the queue.' : ''} ${torrentCopyNote}` : `${effect}${kept}`,
      confirmLabel: deleteFiles ? 'Remove and delete' : 'Remove',
      action: () => removal.mutateAsync(deleteFiles),
    })
    if (!done) return
    leave(id)
    if (deleteFiles && queued.length > 0) await unqueue()
  }

  return (
    <View style={{ gap: space.md }}>
      <Text variant="label" tone="mutedForeground">
        {effect}
        {erases ? '' : kept}
      </Text>
      <List>
        {erases && size > 0 && (
          <ListRow
            wrap
            title="Also delete the files from disk"
            subtitle={chosen ? `${formatBytes(size)} is permanently deleted. This cannot be undone. ${torrentCopyNote}` : 'Files on disk are left alone.'}
            trailing={<Switch accessibilityLabel="Also delete the files from disk" value={chosen} disabled={removal.isPending} trackColor={{ false: colors.borderStrong, true: colors.destructive }} thumbColor={colors.foreground} onValueChange={setChosen} />}
          />
        )}
        <ListRow title={deleteFiles ? 'Remove and delete…' : 'Remove…'} tone="destructive" disabled={removal.isPending} onPress={() => void ask()} trailing={removal.isPending ? <ActivityIndicator size="small" color={colors.foreground} /> : undefined} />
      </List>
    </View>
  )
}
