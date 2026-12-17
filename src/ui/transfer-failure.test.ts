import { failureText, isMissingReleaseError } from '@/ui/transfer-failure'

describe('failureText', () => {
  it.each([
    ['missing segment(s) and no PAR2 files', 'Some articles are missing and the release has no repair data.'],
    ['missing segment(s) and PAR2 recovery could not repair', 'Some articles are missing and repair could not rebuild them.'],
    ['damaged blocks exceed 14 available PAR2 repair blocks', 'Too many articles are missing for PAR2 repair to rebuild this release.'],
    ['too many missing articles (42 missing)', 'This release is missing or incomplete on the configured Usenet servers.'],
    ['release is unavailable on configured servers', 'This release is missing or incomplete on the configured Usenet servers.'],
    ['release rejected by user', 'Release rejected and blocklisted.'],
    ['par2 failed; retry the download', 'Par2 failed'],
    ['no space left', 'No space left'],
    ['   ', ''],
    [null, ''],
    [undefined, ''],
  ])('formats %p cleanly', (input, expected) => {
    expect(failureText(input)).toBe(expected)
  })
})

describe('isMissingReleaseError', () => {
  it('identifies release-specific failures and leaves infrastructure errors alone', () => {
    expect(isMissingReleaseError('too many missing articles')).toBe(true)
    expect(isMissingReleaseError('damaged blocks exceed 5 available PAR2 repair blocks')).toBe(true)
    expect(isMissingReleaseError('missing segment(s) and no PAR2')).toBe(true)
    expect(isMissingReleaseError('release is unavailable')).toBe(true)
    expect(isMissingReleaseError('release rejected by user')).toBe(true)
    expect(isMissingReleaseError('no space left on device')).toBe(false)
    expect(isMissingReleaseError('authentication failed')).toBe(false)
    expect(isMissingReleaseError(undefined)).toBe(false)
  })
})
