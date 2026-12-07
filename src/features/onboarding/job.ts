import { UndoFailed } from '@/session/credentials'

// One request at a time, so a second tap or keyboard submit cannot check twice or mint a second token. cancel aborts
// the running request and drops its outcome: for an address that changed, a server that was changed, or an unmount.
// Only a cancelled sign-in the phone could not undo is still reported, since it may return on the next launch.
export function createJob(onBusy: (busy: boolean) => void) {
  let current: AbortController | null = null
  const cancel = () => {
    current?.abort()
    current = null
    onBusy(false)
  }
  const run = async <T>(task: (signal: AbortSignal) => Promise<T>, onDone: (value: T) => void, onError: (failure: unknown) => void) => {
    if (current) return
    const controller = (current = new AbortController())
    onBusy(true)
    try {
      const value = await task(controller.signal)
      if (!controller.signal.aborted) onDone(value)
    } catch (failure) {
      if (!controller.signal.aborted || failure instanceof UndoFailed) onError(failure)
    } finally {
      if (current === controller) {
        current = null
        onBusy(false)
      }
    }
  }
  return { run, cancel }
}
