import { failureText } from '@/ui/transfer-failure'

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
