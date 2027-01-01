import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ActivityIndicator, Pressable } from 'react-native'

import { staleAfter, type QueryRoot } from '@/api/query-keys'
import { refreshQueries } from '@/session/watch'
import { colors } from '@/theme/tokens'
import { confirm } from '@/ui/confirm'
import { Icon } from '@/ui/icon'

type Topic = 'movies' | 'tv' | 'music' | 'subtitles'

export const torrentCopyNote = 'A torrent that is still seeding keeps its own copy until you remove it from Downloads.'

// A write that takes something out of the library. A failed one may have got part of the way, so every screen asks again either way.
export function useRemoval<T = void>(topic: Topic, write: (input: T) => Promise<unknown>) {
  const queries = useQueryClient()
  const roots = new Set<QueryRoot>([...staleAfter[topic], 'subtitles', 'requests'])
  return useMutation({ mutationFn: write, onSettled: () => void refreshQueries(queries, { predicate: ({ queryKey }) => roots.has(queryKey[0]) }) })
}

// Deletes one file for good, after a warning that names it.
export function DeleteButton({ topic, label, title, message, confirmLabel, action }: { topic: Topic; label: string; title: string; message: string; confirmLabel: string; action: () => Promise<unknown> }) {
  const removal = useRemoval(topic, action)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: removal.isPending }}
      disabled={removal.isPending}
      hitSlop={14}
      onPress={() => void confirm({ title, message, confirmLabel, action: () => removal.mutateAsync() })}
      style={({ pressed }) => pressed && { opacity: 0.6 }}>
      {removal.isPending ? <ActivityIndicator size="small" color={colors.foreground} /> : <Icon ios="trash" android="delete" size={18} tone="destructive" />}
    </Pressable>
  )
}
