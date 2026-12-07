export type Connection = { serverURL: string; token: string }

export type ApiErrorKind = 'network' | 'unauthorized' | 'forbidden' | 'notFound' | 'rateLimited' | 'invalid' | 'server'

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

export function createClient(connection: Connection, fetcher: typeof fetch = fetch): ApiClient {
  const headers = { Authorization: `Bearer ${connection.token}` }

  async function request<T>(method: string, path: string, { query, body, signal, onHeaders }: RequestOptions = {}): Promise<T> {
    let response: Response
    try {
      response = await fetcher(apiURL(connection.serverURL, path, query), {
        method,
        signal,
        // The server refuses writes that are not JSON, including ones with nothing to say.
        headers: method === 'GET' ? headers : { ...headers, 'Content-Type': 'application/json' },
        body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body ?? {}),
      })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new ApiError('network', 'The server could not be reached.')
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
