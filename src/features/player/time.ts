// Seconds in, clock text out: 4:05, or 1:02:03 past the hour.
export function formatTime(seconds: number) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const pad = (value: number) => String(value).padStart(2, '0')
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`
}

// Where to offer to resume, or 0 when a saved position is too close to either end to be worth asking about.
export const resumePoint = (saved: number, duration: number) => (saved >= 30 && (duration <= 0 || saved <= duration - 30) ? saved : 0)
