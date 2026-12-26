import { Stack, useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native'

import type { DownloadLimitMode, DownloadWindow, DownloadWindowAction, OutsideSchedule, TransferPolicy, TransferPolicyConfig } from '@/api/downloads'
import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { Icon } from '@/ui/icon'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Segmented } from '@/ui/segmented'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'
import { useSavePolicy } from '@/features/activity/actions'
import {
  buildPolicyConfig,
  clonePolicyConfig,
  dayGroups,
  describePolicy,
  deviceTimezone,
  formatSpeedLimit,
  hasPolicyIssues,
  limitText,
  maxWindows,
  mbpsToKibPerSecond,
  mibPerSecondToKib,
  newWindowId,
  nextWindow,
  parseDecimal,
  policyFields,
  schedulePresets,
  speedPresetsMib,
  timezoneSuggestions,
  timingHint,
  usesPercentage,
  validatePolicy,
  weekdays,
  type LimitText,
  type PolicyFields,
  type PolicyIssues,
  type WindowIssues,
} from '@/features/activity/policy'
import { usePolicy } from '@/features/activity/queries'

const limitModes: { value: DownloadLimitMode; label: string }[] = [
  { value: 'unlimited', label: 'No limit' },
  { value: 'kbps', label: 'Fixed' },
  { value: 'percent', label: '% of line' },
]

const windowActions: { value: DownloadWindowAction; label: string }[] = [
  { value: 'full', label: 'Full speed' },
  { value: 'limited', label: 'Limited' },
  { value: 'paused', label: 'Paused' },
]

const windowLimitModes: { value: 'kbps' | 'percent'; label: string }[] = [
  { value: 'kbps', label: 'MB/s' },
  { value: 'percent', label: '% of line' },
]

const outsideOptions: { value: OutsideSchedule; label: string }[] = [
  { value: 'normal', label: 'Download normally' },
  { value: 'paused', label: 'Pause' },
]

export function PolicyScreen() {
  const { user, can } = useSession()
  const canEdit = can('settings.write')
  const canView = can('downloads.read') && (can('settings.read') || canEdit)

  if (user && !canView) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Speed & schedule', headerLargeTitle: false }} />
        <EmptyState title="You don’t have access to speed and schedule" note="Ask an administrator to add settings access to your role." />
      </Screen>
    )
  }

  return <PolicyContent canEdit={canEdit} />
}

function PolicyContent({ canEdit }: { canEdit: boolean }) {
  const policy = usePolicy()
  return (
    <Screen onRefresh={policy.refetch}>
      <Stack.Screen options={{ title: 'Speed & schedule', headerLargeTitle: false }} />
      <QueryView query={policy}>
        {(snapshot) => <PolicyEditor snapshot={snapshot} canEdit={canEdit} />}
      </QueryView>
    </Screen>
  )
}

function PolicyEditor({ snapshot, canEdit }: { snapshot: TransferPolicy; canEdit: boolean }) {
  const router = useRouter()
  const save = useSavePolicy()
  const [base, setBase] = useState(snapshot.config)
  const [draft, setDraft] = useState(() => clonePolicyConfig(snapshot.config))
  const [fields, setFields] = useState(() => policyFields(snapshot.config))
  const [dirty, setDirty] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Adopt fresh server values unless the form holds unsaved edits.
  if (snapshot.config !== base) {
    setBase(snapshot.config)
    if (!dirty) {
      setDraft(clonePolicyConfig(snapshot.config))
      setFields(policyFields(snapshot.config))
    }
  }

  const built = buildPolicyConfig(draft, fields)
  const issues = validatePolicy(built)
  const shown: PolicyIssues = attempted ? issues : { windows: {} }
  const invalid = hasPolicyIssues(issues)
  const notice = describePolicy(snapshot)
  const localTz = deviceTimezone()
  const autoTimezone = !draft.timezone || (draft.timezone === 'UTC' && !snapshot.config.scheduleEnabled) ? localTz || draft.timezone : draft.timezone
  const mbps = parseDecimal(fields.mbps)
  const shareValue = parseDecimal(fields.limit.percent)
  const sharePreview = mbps && shareValue ? `About ${formatSpeedLimit((mbpsToKibPerSecond(mbps) * shareValue) / 100)}` : undefined
  const activeSpeedMib = parseDecimal(fields.limit.speedMib)

  const change = (next: TransferPolicyConfig) => {
    setDraft(next)
    setDirty(true)
    setSaveError(null)
  }

  const editFields = (update: (current: PolicyFields) => PolicyFields) => {
    setFields(update)
    setDirty(true)
    setSaveError(null)
  }

  const updateWindow = (id: string, patch: Partial<DownloadWindow>) =>
    change({ ...draft, windows: draft.windows.map((window) => (window.id === id ? { ...window, ...patch } : window)) })

  const addWindows = (windows: DownloadWindow[], outsideSchedule = draft.outsideSchedule) => {
    editFields((current) => ({
      ...current,
      windows: { ...current.windows, ...Object.fromEntries(windows.map((window) => [window.id, limitText(window.limit)])) },
    }))
    change({ ...draft, timezone: autoTimezone, outsideSchedule, windows: [...draft.windows, ...windows] })
  }

  const submit = async () => {
    if (invalid) {
      setAttempted(true)
      return
    }
    setSaveError(null)
    try {
      await save.mutateAsync({ ...built, paused: snapshot.config.paused })
      setDirty(false)
      setAttempted(false)
      router.back()
    } catch (error) {
      setSaveError(describeError(error).note)
    }
  }

  const discard = () => {
    void confirm({
      title: 'Discard your changes?',
      message: 'Your unsaved speed and schedule edits will be lost.',
      confirmLabel: 'Discard',
      action: async () => {
        setDraft(clonePolicyConfig(snapshot.config))
        setFields(policyFields(snapshot.config))
        setDirty(false)
        setAttempted(false)
        setSaveError(null)
      },
    })
  }

  return (
    <View style={styles.form}>
      <Text variant="label" tone="mutedForeground">
        Applies to Usenet and torrents together.
      </Text>
      {!canEdit && <Callout tone="info">Your role can view these settings but not change them.</Callout>}
      {notice && (
        <Callout tone={notice.tone} title={notice.title}>
          {notice.detail || undefined}
        </Callout>
      )}

      <View style={[styles.section, !canEdit && styles.disabled]}>
        <SectionHeader title="Speed cap" />
        <Segmented
          options={limitModes}
          value={draft.limit.mode}
          onChange={(mode) => canEdit && change({ ...draft, limit: { ...draft.limit, mode } })}
        />

        {draft.limit.mode === 'kbps' && (
          <>
            <View style={styles.chips}>
              {speedPresetsMib.map((preset) => {
                const selected = activeSpeedMib !== null && Math.abs(activeSpeedMib - preset) < preset * 0.02
                return (
                  <Chip
                    key={preset}
                    label={`${preset} MB/s`}
                    selected={selected}
                    disabled={!canEdit}
                    onPress={() => editFields((current) => ({ ...current, limit: { ...current.limit, speedMib: String(preset) } }))}
                  />
                )
              })}
            </View>
            <TextField
              label="Combined speed (MB/s)"
              value={fields.limit.speedMib}
              onChangeText={(speedMib) => editFields((current) => ({ ...current, limit: { ...current.limit, speedMib } }))}
              keyboardType="decimal-pad"
              editable={canEdit}
              placeholder="e.g. 5"
              error={shown.speed}
            />
          </>
        )}

        {draft.limit.mode === 'percent' && (
          <View style={styles.fieldBlock}>
            <TextField
              label="Share of your line (%)"
              value={fields.limit.percent}
              onChangeText={(percent) => editFields((current) => ({ ...current, limit: { ...current.limit, percent } }))}
              keyboardType="number-pad"
              editable={canEdit}
              placeholder="50"
              error={shown.share}
            />
            {sharePreview && !shown.share ? (
              <Text variant="label" tone="mutedForeground">
                {sharePreview}
              </Text>
            ) : null}
          </View>
        )}

        {usesPercentage(draft) && (
          <View style={styles.fieldBlock}>
            <TextField
              label="Your line speed (Mbps)"
              value={fields.mbps}
              onChangeText={(value) => editFields((current) => ({ ...current, mbps: value }))}
              keyboardType="decimal-pad"
              editable={canEdit}
              placeholder="e.g. 500"
              error={shown.connection}
            />
            {!shown.connection && (
              <Text variant="label" tone="faintForeground">
                As sold by your provider.
              </Text>
            )}
          </View>
        )}
      </View>

      <View style={[styles.section, !canEdit && styles.disabled]}>
        <View style={styles.switchCard}>
          <View style={styles.switchBody}>
            <Text variant="section">Weekly schedule</Text>
            <Text variant="label" tone="mutedForeground">
              Pause or limit downloads at set times.
            </Text>
          </View>
          <Switch
            accessibilityLabel="Weekly schedule"
            value={draft.scheduleEnabled}
            disabled={!canEdit}
            trackColor={{ false: colors.secondary, true: colors.success }}
            thumbColor={colors.foreground}
            onValueChange={(scheduleEnabled) => change({ ...draft, scheduleEnabled, timezone: scheduleEnabled ? autoTimezone : draft.timezone })}
          />
        </View>

        {draft.scheduleEnabled && (
          <>
            <View style={styles.fieldBlock}>
              <TextField
                label="Timezone"
                value={draft.timezone}
                onChangeText={(timezone) => change({ ...draft, timezone })}
                editable={canEdit}
                placeholder="Europe/Berlin"
                error={shown.timezone}
              />
              {canEdit && localTz && draft.timezone !== localTz ? (
                <Pressable onPress={() => change({ ...draft, timezone: localTz })} style={({ pressed }) => [styles.inlineLink, pressed && styles.pressed]}>
                  <Text variant="label" style={styles.link}>
                    Use {localTz}
                  </Text>
                </Pressable>
              ) : null}
              {canEdit && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tzChips}>
                  {timezoneSuggestions.map((zone) => (
                    <Chip key={zone} label={zone} selected={draft.timezone.trim() === zone} onPress={() => change({ ...draft, timezone: zone })} />
                  ))}
                </ScrollView>
              )}
            </View>

            <View style={styles.fieldBlock}>
              <Text variant="label" tone="mutedForeground">
                Outside these windows
              </Text>
              <Segmented
                options={outsideOptions}
                value={draft.outsideSchedule}
                onChange={(outsideSchedule) => canEdit && change({ ...draft, outsideSchedule })}
              />
            </View>

            {shown.overlap ? <Callout tone="danger">{shown.overlap}</Callout> : null}

            {draft.windows.length === 0 ? (
              <View style={styles.presets}>
                <Text variant="label" tone="mutedForeground">
                  Start from a common schedule, or add your own window.
                </Text>
                {canEdit &&
                  schedulePresets.map((preset) => (
                    <Button
                      key={preset.label}
                      label={preset.label}
                      variant="outline"
                      size="sm"
                      onPress={() => addWindows([{ ...preset.window, id: newWindowId(), days: [...preset.window.days] }], preset.outside)}
                    />
                  ))}
              </View>
            ) : (
              <View style={styles.windows}>
                {draft.windows.map((window, index) => (
                  <WindowCard
                    key={window.id}
                    window={window}
                    index={index}
                    entry={fields.windows[window.id] ?? limitText(window.limit)}
                    mbps={mbps}
                    issues={shown.windows[window.id]}
                    canEdit={canEdit}
                    onChange={(patch) => updateWindow(window.id, patch)}
                    onFields={(patch) =>
                      editFields((current) => ({
                        ...current,
                        windows: { ...current.windows, [window.id]: { ...(current.windows[window.id] ?? limitText(window.limit)), ...patch } },
                      }))
                    }
                    onRemove={() => change({ ...draft, windows: draft.windows.filter((item) => item.id !== window.id) })}
                  />
                ))}
              </View>
            )}

            {canEdit && draft.windows.length < maxWindows && (
              <Button
                label="Add window"
                variant="outline"
                size="sm"
                icon={<Icon ios="plus" android="add" size={15} tone="foreground" />}
                onPress={() => addWindows([nextWindow(draft.windows.at(-1))])}
              />
            )}
          </>
        )}
      </View>

      {saveError ? <Callout tone="danger">{saveError}</Callout> : attempted && invalid ? <Callout tone="danger">Fix the highlighted fields before saving.</Callout> : null}

      {canEdit && (
        <View style={styles.footer}>
          <Button label="Save" busy={save.isPending} disabled={!dirty} onPress={() => void submit()} />
          {dirty && <Button label="Discard changes" variant="outline" disabled={save.isPending} onPress={discard} />}
        </View>
      )}
    </View>
  )
}

function WindowCard({
  window,
  index,
  entry,
  mbps,
  issues,
  canEdit,
  onChange,
  onFields,
  onRemove,
}: {
  window: DownloadWindow
  index: number
  entry: LimitText
  mbps: number | null
  issues?: WindowIssues
  canEdit: boolean
  onChange: (patch: Partial<DownloadWindow>) => void
  onFields: (patch: Partial<LimitText>) => void
  onRemove: () => void
}) {
  const label = window.name.trim() || `Window ${index + 1}`
  const percent = window.limit.mode === 'percent'
  const share = parseDecimal(entry.percent)
  const preview = percent && mbps && share ? `About ${formatSpeedLimit((mbpsToKibPerSecond(mbps) * share) / 100)}` : undefined
  const hint = timingHint(window)

  const toggleDay = (dayIndex: number) => {
    if (!canEdit) return
    const selected = window.days.includes(dayIndex)
    onChange({ days: selected ? window.days.filter((day) => day !== dayIndex) : [...window.days, dayIndex].sort((a, b) => a - b) })
  }

  return (
    <View style={styles.windowCard}>
      <View style={styles.windowHeader}>
        <View style={styles.windowName}>
          <TextField
            label="Window name"
            value={window.name}
            onChangeText={(name) => onChange({ name })}
            editable={canEdit}
            autoCapitalize="sentences"
            placeholder={`Window ${index + 1}`}
          />
        </View>
        {canEdit && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${label}`}
            hitSlop={8}
            onPress={onRemove}
            style={({ pressed }) => [styles.removeButton, pressed && styles.pressed]}>
            <Icon ios="trash" android="delete" size={18} tone="destructive" />
          </Pressable>
        )}
      </View>

      <View style={styles.fieldBlock}>
        <Text variant="label" tone="mutedForeground">
          Days
        </Text>
        <View style={[styles.daysTrack, issues?.days ? styles.daysInvalid : null]}>
          {weekdays.map((day, dayIndex) => {
            const selected = window.days.includes(dayIndex)
            return (
              <Pressable
                key={day}
                accessibilityRole="button"
                accessibilityLabel={day}
                accessibilityState={{ selected, disabled: !canEdit }}
                disabled={!canEdit}
                onPress={() => toggleDay(dayIndex)}
                style={({ pressed }) => [styles.dayPill, selected && styles.daySelected, pressed && !selected && styles.pressed]}>
                <Text variant="label" tone={selected ? 'foreground' : 'faintForeground'} style={styles.dayText}>
                  {day[0]}
                </Text>
              </Pressable>
            )
          })}
        </View>
        {canEdit && (
          <View style={styles.chips}>
            {dayGroups.map((group) => (
              <Chip
                key={group.label}
                label={group.label}
                selected={window.days.length === group.days.length && group.days.every((day) => window.days.includes(day))}
                onPress={() => onChange({ days: [...group.days] })}
              />
            ))}
          </View>
        )}
        {issues?.days ? (
          <Text variant="label" tone="destructive">
            {issues.days}
          </Text>
        ) : null}
      </View>

      <View style={styles.fieldBlock}>
        <View style={styles.timeRow}>
          <View style={styles.timeSlot}>
            <TextField
              label="From"
              value={window.start}
              onChangeText={(start) => onChange({ start })}
              editable={canEdit}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              placeholder="09:00"
              error={issues?.start}
            />
          </View>
          <View style={styles.timeSlot}>
            <TextField
              label="Until"
              value={window.end}
              onChangeText={(end) => onChange({ end })}
              editable={canEdit}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              placeholder="17:00"
              error={issues?.end}
            />
          </View>
        </View>
        {hint ? (
          <Text variant="label" tone="mutedForeground">
            {hint}
          </Text>
        ) : null}
      </View>

      <View style={styles.fieldBlock}>
        <Text variant="label" tone="mutedForeground">
          Downloads
        </Text>
        <Segmented
          options={windowActions}
          value={window.action}
          onChange={(action) =>
            canEdit &&
            onChange({
              action,
              limit: action === 'limited' && window.limit.mode === 'unlimited' ? { mode: 'kbps', value: mibPerSecondToKib(2) } : window.limit,
            })
          }
        />
      </View>

      {window.action === 'limited' && (
        <View style={styles.fieldBlock}>
          <Segmented
            options={windowLimitModes}
            value={percent ? 'percent' : 'kbps'}
            onChange={(mode) => canEdit && onChange({ limit: { ...window.limit, mode } })}
          />
          <TextField
            label={percent ? 'Share (%)' : 'Speed (MB/s)'}
            value={percent ? entry.percent : entry.speedMib}
            onChangeText={(value) => onFields(percent ? { percent: value } : { speedMib: value })}
            editable={canEdit}
            keyboardType={percent ? 'number-pad' : 'decimal-pad'}
            placeholder={percent ? '50' : '2'}
            error={issues?.speed}
          />
          {preview && !issues?.speed ? (
            <Text variant="label" tone="mutedForeground">
              {preview}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  )
}

function Chip({ label, selected, disabled, onPress }: { label: string; selected?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}>
      <Text variant="label" tone={selected ? 'foreground' : 'mutedForeground'} style={styles.chipText}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  section: { gap: space.md },
  disabled: { opacity: 0.72 },
  fieldBlock: { gap: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tzChips: { flexDirection: 'row', gap: space.xs, paddingTop: space.xs },
  chip: {
    minHeight: 34,
    paddingHorizontal: space.md,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  chipSelected: { backgroundColor: colors.accent, borderColor: colors.foreground },
  chipText: { fontWeight: '600', fontVariant: ['tabular-nums'] },
  switchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  switchBody: { flex: 1, gap: 2 },
  link: { fontWeight: '600' },
  inlineLink: { alignSelf: 'flex-start', paddingVertical: space.xs },
  presets: { gap: space.sm },
  windows: { gap: space.md },
  windowCard: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  windowHeader: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  windowName: { flex: 1 },
  removeButton: {
    width: 44,
    height: 48,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.inset,
  },
  daysTrack: {
    flexDirection: 'row',
    gap: 2,
    padding: 3,
    borderRadius: radius.lg,
    backgroundColor: colors.inset,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  daysInvalid: { borderColor: colors.destructive },
  dayPill: { flex: 1, minHeight: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  daySelected: { backgroundColor: colors.accent, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong },
  dayText: { fontWeight: '600' },
  timeRow: { flexDirection: 'row', gap: space.md },
  timeSlot: { flex: 1 },
  footer: { gap: space.sm },
  pressed: { opacity: 0.7 },
})
