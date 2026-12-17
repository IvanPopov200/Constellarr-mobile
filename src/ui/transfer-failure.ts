// Formats backend transfer failure reasons into plain sentences, mirroring Constellarr/frontend/src/components/torrents-shared.ts.
export function failureText(error: string | null | undefined) {
  const raw = (error ?? '').trim()
  if (!raw) return ''
  if (/missing segment\(s\) and no PAR2/i.test(raw)) return 'Some articles are missing and the release has no repair data.'
  if (/missing segment\(s\) and PAR2 recovery could not repair/i.test(raw)) return 'Some articles are missing and repair could not rebuild them.'
  if (/damaged blocks exceed/i.test(raw)) return 'Too many articles are missing for PAR2 repair to rebuild this release.'
  if (/too many missing articles|release is unavailable/i.test(raw)) return 'This release is missing or incomplete on the configured Usenet servers.'
  if (/release rejected by user/i.test(raw)) return 'Release rejected and blocklisted.'
  const trimmed = raw.replace(/; retry the download$/i, '')
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}
