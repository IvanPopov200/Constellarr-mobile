import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { requestTitle, type ExploreCard, type TitleView } from '@/api/discovery'
import { activeRequest, canRequest } from '@/features/explore/state'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { confirm, notify } from '@/ui/confirm'
import { seasonScope } from '@/ui/request-status'
import { routes } from '@/ui/routes'
import { Text } from '@/ui/text'

export function RequestButton({ card, seasons, compact = false, pill = false }: { card: ExploreCard; seasons?: TitleView['seasons']; compact?: boolean; pill?: boolean }) {
  const { can } = useSession()
  if (!canRequest(card, can)) return null
  return <RequestForm key={`${card.mediaType}-${card.tmdbId}-${card.requestId}-${card.requestSeasons}`} card={card} seasons={seasons} compact={compact} pill={pill} />
}

function RequestForm({ card, seasons, compact, pill }: { card: ExploreCard; seasons?: TitleView['seasons']; compact: boolean; pill: boolean }) {
  const client = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const router = useRouter()
  const expanding = activeRequest(card)
  const existing = expanding ? card.requestSeasons ?? [] : []
  const [picked, setPicked] = useState<number[] | undefined>(expanding ? existing : undefined)
  const [busy, setBusy] = useState(false)
  const series = card.mediaType === 'tv'
  const submit = useMutation({ mutationFn: () => requestTitle(client, card.mediaType, card.tmdbId, picked) })

  if (series && compact) {
    return (
      <Button
        label="Choose seasons"
        size="sm"
        pill={pill}
        variant={pill ? 'primary' : 'outline'}
        onPress={() => router.push(routes.exploreTitle('tv', card.tmdbId))}
      />
    )
  }

  const toggle = (number: number) => {
    const current = picked ?? existing
    const next = current.includes(number) ? current.filter((value) => value !== number) : [...current, number].sort((a, b) => a - b)
    setPicked(next.length ? next : undefined)
  }
  const ask = async () => {
    const what = series ? (picked ? seasonScope(picked) : 'The whole series, including future seasons') : card.title
    const review = expanding && card.requestStatus !== 'pending' ? ' This returns the request to review.' : ''
    setBusy(true)
    await confirm({
      title: expanding ? `Expand your request for ${card.title}?` : `Request ${card.title}?`,
      message: `${what} will be requested from your server.${review}`,
      confirmLabel: expanding ? 'Expand request' : 'Request',
      destructive: false,
      action: async () => {
        const result = await submit.mutateAsync()
        void queries.invalidateQueries({ queryKey: ['explore'] })
        void queries.invalidateQueries({ queryKey: ['requests'] })
        if (result.requestId && can('requests.read')) router.push(routes.request(result.requestId))
        else notify('Request sent', card.title)
      },
    })
    setBusy(false)
  }
  const choices = seasons?.filter((item) => item.number > 0) ?? []
  const unchanged = expanding && picked?.length === existing.length
  return (
    <View style={styles.form}>
      {series && (choices.length > 0 || expanding) && (
        <>
          <Text variant="section">{expanding ? 'Request more seasons' : 'Choose seasons'}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: !picked }} onPress={() => setPicked(undefined)} style={[styles.chip, !picked && styles.selected]}>
              <Text variant="label" tone={picked ? 'mutedForeground' : 'primaryForeground'}>Whole series</Text>
            </Pressable>
            {choices.map(({ number }) => {
              const selected = picked?.includes(number) === true
              const locked = existing.includes(number)
              return (
                <Pressable
                  key={number}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`Season ${number}${locked ? ', already requested' : ''}`}
                  accessibilityState={{ checked: selected, disabled: locked }}
                  disabled={locked || busy}
                  onPress={() => toggle(number)}
                  style={[styles.chip, selected && styles.selected]}>
                  <Text variant="label" tone={selected ? 'primaryForeground' : 'mutedForeground'}>Season {number}</Text>
                </Pressable>
              )
            })}
          </ScrollView>
          <Text variant="label" tone="mutedForeground">{picked ? `${seasonScope(picked)} only` : 'Includes future seasons'}</Text>
        </>
      )}
      <Button
        label={expanding ? 'Expand request' : compact ? 'Request' : series && !picked ? 'Request whole series' : 'Request title'}
        {...(compact ? { accessibilityLabel: `Request ${card.title}` } : {})}
        size={compact ? 'sm' : 'md'}
        pill={pill}
        variant={compact && !pill ? 'outline' : 'primary'}
        disabled={unchanged}
        busy={busy}
        onPress={ask}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  form: { gap: space.sm },
  chips: { gap: space.sm },
  chip: { borderRadius: radius.full, paddingHorizontal: space.lg, minHeight: 44, justifyContent: 'center', backgroundColor: colors.raised },
  selected: { backgroundColor: colors.primary },
})
