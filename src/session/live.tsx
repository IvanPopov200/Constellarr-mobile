import { focusManager, useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'

import { streamEvents, type ServerEvent } from '@/api/events'
import { staleAfter, type QueryRoot } from '@/api/query-keys'
import { useSession } from '@/session/session'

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
export function LiveProvider({ children }: { children: ReactNode }) {
  const { client } = useSession()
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
    const controller = new AbortController()
    const pending = new Set<QueryRoot>()
    let flush: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempt = 0

    // A burst of changes, such as a whole season importing, becomes one refetch per root.
    const markStale = (roots: QueryRoot[]) => {
      roots.forEach((root) => pending.add(root))
      flush ??= setTimeout(() => {
        flush = undefined
        pending.forEach((root) => queries.invalidateQueries({ queryKey: [root] }))
        pending.clear()
      }, 250)
    }
    const onOpen = () => {
      attempt = 0
      setConnected(true)
      // Whatever changed while the stream was closed was never announced.
      if (opened.current) queries.invalidateQueries()
      opened.current = true
    }
    const onEvent = (event: ServerEvent) => {
      listeners.forEach((listener) => listener(event))
      if (event.topic === 'resync') queries.invalidateQueries()
      else if (event.topic !== 'progress') markStale(staleAfter[event.topic])
    }
    const connect = () => {
      streamEvents(client, onOpen, onEvent, controller.signal)
        .catch(() => undefined)
        .finally(() => {
          setConnected(false)
          if (!controller.signal.aborted) retry = setTimeout(connect, Math.min(30_000, 2_000 * 2 ** attempt++))
        })
    }
    connect()
    return () => {
      controller.abort()
      clearTimeout(retry)
      clearTimeout(flush)
      setConnected(false)
    }
  }, [client, foreground, queries])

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
