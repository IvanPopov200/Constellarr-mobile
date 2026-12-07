// Mirrors the web app's tokens (Constellarr/frontend/src/index.css and docs/DESIGN.md); keep both in step.
export const colors = {
  background: '#0a0a0b',
  card: '#141416',
  raised: '#1c1c1e',
  inset: '#0e0e10',
  secondary: '#232325',
  accent: '#2c2c2e',
  foreground: '#f5f5f7',
  mutedForeground: '#a1a1a6',
  faintForeground: '#8e8e93',
  primary: '#f5f5f7',
  primaryForeground: '#0a0a0b',
  signal: '#ff9f0a',
  destructive: '#ff453a',
  success: '#30d158',
  info: '#64d2ff',
  border: 'rgba(255,255,255,0.08)',
  borderStrong: 'rgba(255,255,255,0.14)',
  input: 'rgba(255,255,255,0.12)',
  hueMovies: '#ffd60a',
  hueTv: '#64d2ff',
  hueMusic: '#30d158',
  hueSubtitles: '#bf5af2',
} as const

export type ColorToken = keyof typeof colors

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

export const radius = { sm: 5, md: 8, lg: 10, xl: 14, full: 999 } as const

// Sizes follow docs/DESIGN.md; the system font is SF Pro on iOS and Roboto on Android.
export const type = {
  pageTitle: { fontSize: 30, lineHeight: 36, fontWeight: '700' },
  mediaTitle: { fontSize: 26, lineHeight: 32, fontWeight: '700' },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  section: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 21, fontWeight: '400' },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
} as const

export type TypeToken = keyof typeof type
