import { useEffect, useState } from 'react'

// Waits until typing pauses, so each search is one request; clearing the field shows at once.
export function useSettled(value: string, ms = 400) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return value ? settled : ''
}
