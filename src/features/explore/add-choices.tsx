import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'

import { getAddOptions, type AddChoice, type AddOptions, type SeriesMonitor } from '@/api/discovery'
import { useApi } from '@/session/session'
import { space } from '@/theme/tokens'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Segmented } from '@/ui/segmented'

const monitors: { value: SeriesMonitor; label: string }[] = [
  { value: 'all', label: 'All episodes' },
  { value: 'future', label: 'Future' },
  { value: 'none', label: 'None' },
]
const otherModes: Partial<Record<SeriesMonitor, string>> = { missing: 'Missing', existing: 'Existing', first: 'First season', latest: 'Latest season' }

// Profiles and folders sit behind settings.read; without it the lists come back empty and the server's defaults apply.
export function useAddOptions(type: AddChoice['mediaType']) {
  const client = useApi()
  return useQuery({ queryKey: ['explore', 'add-options', type], queryFn: ({ signal }) => getAddOptions(client, type, signal), staleTime: 5 * 60_000 }).data
}

// The names the confirmation states; an empty choice means the server's first profile and folder for a new title,
// and leaves an existing one where it is (defaults false).
export function chosenPlaces(choice: AddChoice, options?: AddOptions, defaults = true) {
  return {
    profile: (options?.profiles.find((profile) => profile.id === choice.profileId) ?? (defaults ? options?.profiles[0] : undefined))?.name,
    root: (options?.roots.find((root) => root.id === choice.rootId) ?? (defaults ? options?.roots[0] : undefined))?.path,
  }
}

// One setting that opens in place into its options, since a phone has no select element on both platforms.
function Picker({ label, value, options, onChange }: { label: string; value: string; options: { id: string; name: string }[]; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  if (options.length < 2) return null
  const current = options.find((option) => option.id === value) ?? options[0]
  return (
    <List>
      <ListRow title={label} subtitle={current.name} chevron onPress={() => setOpen(!open)} />
      {open &&
        options.map((option) => (
          <ListRow
            key={option.id}
            title={option.name}
            trailing={option.id === current.id ? <Icon ios="checkmark" android="check" /> : undefined}
            onPress={() => {
              onChange(option.id)
              setOpen(false)
            }}
          />
        ))}
    </List>
  )
}

// Monitoring, quality profile, and root folder for adding or approving a title, defaulted to the server's first ones.
export function AddChoices({ choice, onChange, options }: { choice: AddChoice; onChange: (choice: AddChoice) => void; options?: AddOptions }) {
  // A retried approval may start from a mode set in the web app; it stays on offer exactly as saved.
  const [saved] = useState(choice.mediaType === 'tv' ? choice.monitor : 'all')
  const label = otherModes[saved]
  const modes = label ? [...monitors, { value: saved, label }] : monitors
  return (
    <View style={{ gap: space.md }}>
      {choice.mediaType === 'movie' ? (
        <Segmented
          options={[
            { value: 'on', label: 'Monitored' },
            { value: 'off', label: 'Not monitored' },
          ]}
          value={choice.monitored ? 'on' : 'off'}
          onChange={(value) => onChange({ ...choice, monitored: value === 'on' })}
        />
      ) : (
        <Segmented options={modes} value={choice.monitor} onChange={(monitor) => onChange({ ...choice, monitor })} />
      )}
      <Picker label="Quality profile" value={choice.profileId} options={options?.profiles ?? []} onChange={(profileId) => onChange({ ...choice, profileId })} />
      <Picker label="Root folder" value={choice.rootId} options={(options?.roots ?? []).map(({ id, path }) => ({ id, name: path }))} onChange={(rootId) => onChange({ ...choice, rootId })} />
    </View>
  )
}
