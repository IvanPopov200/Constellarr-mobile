import { useQueryClient } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useRef, useState } from 'react'
import { Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native'

import type { CalendarEntry, MediaType } from '@/api/calendar'
import { coverageNote, dayLabel, entryDetail, entryHref, entryStatus, groupByDay, type Kind } from '@/features/calendar/agenda'
import { loadedRange, loadWindow, refused, todayLoaded, useAgenda, useToday } from '@/features/calendar/queries'
import { useSession } from '@/session/session'
import { refreshQueries } from '@/session/watch'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { ChipRow } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { formatDate } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

const kinds: { value: Kind; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'movie', label: 'Movies' },
  { value: 'tv', label: 'TV' },
  { value: 'music', label: 'Music' },
]

const hues: Record<MediaType, string> = { movie: colors.hueMovies, tv: colors.hueTv, music: colors.hueMusic }

export function CalendarScreen() {
  const denied = refused(useSession().user)
  const today = useToday()
  const query = useAgenda(today, !denied)
  const queries = useQueryClient()
  const [kind, setKind] = useState<Kind>('all')
  const [refreshing, setRefreshing] = useState(false)
  const list = useRef<SectionList<CalendarEntry[], { day: string }>>(null)
  const retry = useRef(false)

  if (denied) {
    return (
      <Screen>
        <EmptyState title="You don’t have access to the calendar" note="Ask an administrator to let your role see the library." />
      </Screen>
    )
  }

  const data = query.data
  const range = data && loadedRange(data.pageParams)
  const days = range ? groupByDay(data.pages.flatMap((page) => page.entries), kind, today, range) : []
  const sections = days.map((group) => ({ key: group.day, day: group.day, data: [group.entries] }))
  const available = new Set(data?.pages[0].sources.filter((source) => source.available).map((source) => source.mediaType))
  const options = kinds.filter((option) => option.value === 'all' || available.has(option.value))
  const note = range && coverageNote(data.pages.map((page) => page.entries.length), range, today, available.has('music') && (kind === 'all' || kind === 'music'))

  const jumpToToday = (again = true) => {
    retry.current = again
    if (data && !todayLoaded(queries, today, data.pageParams)) return
    const index = days.findIndex((group) => group.day >= today)
    if (index !== -1) list.current?.scrollToLocation({ sectionIndex: index, itemIndex: 0, viewOffset: 0 })
  }
  // Waits for a window still loading instead of cancelling it; only the Today reset cancels paging.
  const refresh = async () => {
    setRefreshing(true)
    await refreshQueries(queries, { queryKey: ['calendar', 'agenda', today], exact: true })
    setRefreshing(false)
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => jumpToToday()} hitSlop={space.sm} accessibilityRole="button" accessibilityLabel="Jump to today">
              <Text style={styles.today}>Today</Text>
            </Pressable>
          ),
        }}
      />
      <SectionList
        ref={list}
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        stickySectionHeadersEnabled
        keyExtractor={(_, index) => String(index)}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} />}
        onEndReached={() => range && loadWindow(query, true)}
        // Holds the rows in view when a window is dropped above them; at the top, Show earlier still reveals what it loaded.
        maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: space.xl }}
        // An entry far from the rendered rows cannot be measured; land near it, then try once more.
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          list.current?.getScrollResponder()?.scrollTo({ y: index * averageItemLength, animated: false })
          if (retry.current) setTimeout(() => jumpToToday(false), 100)
        }}
        renderSectionHeader={({ section }) => {
          const isToday = section.day === today
          return (
            <View style={styles.dayHeader}>
              {isToday && <View style={styles.todayDot} />}
              <Text variant="heading" tone={isToday ? 'signal' : 'foreground'} accessibilityRole="header" numberOfLines={1}>
                {dayLabel(section.day, today)}
              </Text>
            </View>
          )
        }}
        renderItem={({ item }) =>
          item.length > 0 ? (
            <List>
              {item.map((entry) => (
                <EntryRow key={entry.id} entry={entry} today={today} />
              ))}
            </List>
          ) : (
            <Text tone="mutedForeground">Nothing today</Text>
          )
        }
        ListHeaderComponent={
          <View style={styles.block}>
            {options.length > 2 && <ChipRow options={options} value={kind} onChange={setKind} />}
            {/* Keeps a failed refresh visible above rows that are still shown; the empty and loading cases are below. */}
            {sections.length > 0 && <QueryView query={query}>{() => null}</QueryView>}
            {range && (
              <Button label="Show earlier" variant="outline" busy={query.isFetchingPreviousPage} disabled={query.isFetching && !query.isFetchingPreviousPage} onPress={() => loadWindow(query, false)} />
            )}
          </View>
        }
        ListEmptyComponent={
          <QueryView query={query} empty={{ when: () => true, title: 'Nothing in this window', note: range && `${formatDate(range.from)} – ${formatDate(range.to)}` }}>
            {() => null}
          </QueryView>
        }
        ListFooterComponent={
          range && (
            <View style={styles.block}>
              <Button label="Show later" variant="outline" busy={query.isFetchingNextPage} disabled={query.isFetching && !query.isFetchingNextPage} onPress={() => loadWindow(query, true)} />
              <Text variant="label" tone="faintForeground">
                Loaded {formatDate(range.from)} to {formatDate(range.to)}
                {note && ` · ${note}`}
              </Text>
            </View>
          )
        }
      />
    </>
  )
}

function EntryRow({ entry, today }: { entry: CalendarEntry; today: string }) {
  const status = entryStatus(entry, today)
  return (
    <ListRow
      title={entry.title}
      href={entryHref(entry)}
      leading={<Poster src={entry.poster} title={entry.title} kind={entry.mediaType} width={36} />}
      subtitle={
        <>
          <View style={styles.detail}>
            <View style={[styles.dot, { backgroundColor: hues[entry.mediaType] }]} />
            <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.detailText}>
              {entryDetail(entry)}
            </Text>
          </View>
          {status && <StatusLabel status={status} />}
        </>
      }
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: space.lg, paddingBottom: space.xl },
  block: { gap: space.md, paddingVertical: space.md },
  today: { color: colors.foreground, fontWeight: '600' },
  dayHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.background, paddingTop: space.lg, paddingBottom: space.sm },
  todayDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.signal },
  detail: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, minWidth: 0 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  detailText: { flexShrink: 1, fontVariant: ['tabular-nums'] },
})
