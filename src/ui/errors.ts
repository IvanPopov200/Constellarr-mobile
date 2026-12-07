import { ApiError } from '@/api/client'

export type Problem = { title: string; note: string; retry: boolean }

// What went wrong and what to do next, in words a person can act on; only the server's own sentence is shown verbatim.
export function describeError(error: unknown): Problem {
  if (!(error instanceof ApiError)) return { title: 'Something went wrong', note: 'Try again.', retry: true }
  switch (error.kind) {
    case 'network':
      return { title: 'Can’t reach the server', note: 'Check that this phone is on the same network or VPN as Constellarr.', retry: true }
    case 'forbidden':
      return { title: 'You don’t have access to this', note: 'Ask an administrator to add the permission to your role.', retry: false }
    case 'notFound':
      return { title: 'This is no longer here', note: 'It may have been removed from the server.', retry: false }
    case 'unauthorized':
      return { title: 'This phone was signed out', note: 'Connect again with a new device token from the web app.', retry: false }
    case 'rateLimited':
      return { title: 'The server is busy', note: error.message, retry: true }
    default:
      return { title: 'Something went wrong', note: error.message, retry: true }
  }
}
