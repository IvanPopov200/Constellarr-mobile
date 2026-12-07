export type Connection = { serverURL: string; token: string }

export type ApiErrorKind = 'network' | 'unauthorized' | 'forbidden' | 'notFound' | 'rateLimited' | 'invalid' | 'server' | 'redirected'

// Callers branch on kind; message is the server's own sentence and is safe to show. body is the decoded answer, for its structured flags.
export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status = 0,
    readonly body?: unknown,
  ) {
    super(message)
  }
}

type Query = Record<string, string | number | boolean | undefined>
// onHeaders hears the response headers of a successful answer, such as a search's X-Indexer-Failures.
type RequestOptions = { query?: Query; body?: unknown; signal?: AbortSignal; onHeaders?: (headers: Headers) => void }

export type ApiClient = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'body'>) => Promise<T>
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>) => Promise<T>
  put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>) => Promise<T>
  delete: <T>(path: string, options?: Omit<RequestOptions, 'body'>) => Promise<T>
  // Posters and artwork need the same credentials as JSON calls.
  authorized: (path: string) => { uri: string; headers: Record<string, string> }
}

function kindFor(status: number): ApiErrorKind {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'notFound'
  if (status === 429) return 'rateLimited'
  return status >= 500 ? 'server' : 'invalid'
}

export function apiURL(serverURL: string, path: string, query?: Query) {
  const search = Object.entries(query ?? {})
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
  return `${serverURL.replace(/\/+$/, '')}/api/v1${path}${search ? `?${search}` : ''}`
}

// The address the server forwards to, less the API path, for the person to enter instead; undefined when it cannot be told.
function forwardedTo(requestURL: string, location: string | null) {
  try {
    return location ? new URL(location, requestURL).href.split('/api/v1/')[0].replace(/\/+$/, '') : undefined
  } catch {
    return undefined
  }
}

export function createClient(connection: Connection, fetcher: typeof fetch = fetch): ApiClient {
  const headers = { Authorization: `Bearer ${connection.token}` }

  async function request<T>(method: string, path: string, { query, body, signal, onHeaders }: RequestOptions = {}): Promise<T> {
    const url = apiURL(connection.serverURL, path, query)
    let response: Response
    try {
      response = await fetcher(url, {
        method,
        signal,
        // A followed redirect would resend the token, a password, or a pairing code wherever it points, http:// included,
        // without the warning the typed address passed, so the person enters the final address instead.
        redirect: 'manual',
        // The server refuses writes that are not JSON, including ones with nothing to say.
        headers: method === 'GET' ? headers : { ...headers, 'Content-Type': 'application/json' },
        body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body ?? {}),
      })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new ApiError('network', 'The server could not be reached.')
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      const target = forwardedTo(url, response.headers.get('location'))
      throw new ApiError('redirected', target ? `This server address forwards to ${target}, which the app does not follow. Connect with that address instead.` : 'This server address forwards somewhere else, which the app does not follow. Connect with the address your browser ends up at instead.', response.status)
    }
    const text = await response.text()
    let payload: unknown
    try {
      payload = text ? JSON.parse(text) : undefined
    } catch {
      payload = undefined
    }
    if (!response.ok) {
      const message = (payload as { error?: unknown } | undefined)?.error
      throw new ApiError(kindFor(response.status), typeof message === 'string' ? message : `The server answered ${response.status}.`, response.status, payload)
    }
    onHeaders?.(response.headers)
    return payload as T
  }

  return {
    get: (path, options) => request('GET', path, options),
    post: (path, body, options) => request('POST', path, { ...options, body }),
    put: (path, body, options) => request('PUT', path, { ...options, body }),
    delete: (path, options) => request('DELETE', path, options),
    authorized: (path) => ({ uri: apiURL(connection.serverURL, path), headers }),
  }
}
