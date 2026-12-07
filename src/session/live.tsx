import { focusManager, useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'

import type { ServerEvent } from '@/api/events'
import { useSession } from '@/session/session'
import { watchEvents } from '@/session/watch'

// TanStack pauses refetchInterval and refetches stale queries on return only when it knows whether the app is in front.
focusManager.setEventListener((setFocused) => {
  const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'))
  return () => subscription.remove()
})

type Listener = (event: ServerEvent) => void

const listeners = new Set<Listener>()
const LiveContext = createContext(false)

// One event stream per signed-in app in the foreground. Each change marks the matching query roots stale, so the
// screens showing them refetch; while the stream is down, screens fall back to polling (usePollInterval).
// A refused stream makes the session ask the server whether the token was revoked, as a refused query does.
export function LiveProvider({ children }: { children: ReactNode }) {
  const { client, recheck } = useSession()
  const queries = useQueryClient()
  const [connected, setConnected] = useState(false)
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  const opened = useRef(false)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setForeground(state === 'active'))
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (!client || !foreground) return
    // Each opening also rechecks the account: permissions may have changed meanwhile, and an offline launch never learnt it.
    const onConnected = (open: boolean) => {
      setConnected(open)
      if (open) recheck()
    }
    return watchEvents({ client, queries, opened, onEvent: (event) => listeners.forEach((listener) => listener(event)), onConnected, onUnauthorized: recheck })
  }, [client, foreground, queries, recheck])

  return <LiveContext value={connected}>{children}</LiveContext>
}

// True while change events are arriving.
export function useLive() {
  return use(LiveContext)
}

// refetchInterval for a screen that must stay current: off while the event stream is open, every ms while it is not.
export function usePollInterval(ms: number) {
  return useLive() ? false : ms
}

// Delivers every server event, e.g. transfer progress to patch rows with queryClient.setQueryData instead of refetching.
export function useServerEvents(listener: Listener) {
  useEffect(() => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [listener])
}
