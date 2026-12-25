// Where to offer to resume, or 0 when a saved position is too close to either end to be worth asking about.
export const resumePoint = (saved: number, duration: number) => (saved >= 30 && (duration <= 0 || saved <= duration - 30) ? saved : 0)
