import { ApiError } from '@/api/client'
import { describeError } from '@/ui/errors'

describe('describeError', () => {
  it.each([
    ['network', 'Can’t reach the server', true],
    ['forbidden', 'You don’t have access to this', false],
    ['notFound', 'This is no longer here', false],
    ['unauthorized', 'This phone was signed out', false],
  ] as const)('explains %s and offers a retry only when it can help', (kind, title, retry) => {
    expect(describeError(new ApiError(kind, 'server words'))).toMatchObject({ title, retry })
  })

  it('passes the server’s own sentence through for other failures', () => {
    expect(describeError(new ApiError('invalid', 'The quality profile is in use.'))).toEqual({ title: 'Something went wrong', note: 'The quality profile is in use.', retry: true })
  })

  it('never shows the text of an unexpected error', () => {
    expect(describeError(new TypeError('http://nas?token=ctlr_secret')).note).not.toContain('ctlr_secret')
  })
})
