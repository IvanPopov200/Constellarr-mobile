import { Alert, type AlertButton } from 'react-native'

import { createClient } from '@/api/client'

import { sendPassword } from './jellyfin-password'

const answer = (label: string) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => (buttons as AlertButton[]).find((button) => button.text === label)?.onPress?.())

function server(serverURL: string) {
  const fetcher = jest.fn(async () => new Response(null, { status: 204 }))
  return { fetcher, client: createClient({ serverURL, token: 't' }, fetcher as unknown as typeof fetch) }
}

const live = new AbortController().signal

afterEach(() => jest.restoreAllMocks())

it('asks before the password crosses the internet unencrypted, and sends nothing when declined', async () => {
  const alert = answer('Cancel')
  const { fetcher, client } = server('http://media.example.com')
  await expect(sendPassword(client, 'http://media.example.com', 'secret', live)).resolves.toBe(false)
  expect(alert).toHaveBeenCalledWith('Not encrypted', expect.stringContaining('your Jellyfin password'), expect.anything(), expect.anything())
  expect(fetcher).not.toHaveBeenCalled()
})

it('sends once the person accepts, and asks again for the next password', async () => {
  const alert = answer('Send anyway')
  const { fetcher, client } = server('http://media.example.com')
  await expect(sendPassword(client, 'http://media.example.com', 'secret', live)).resolves.toBe(true)
  await sendPassword(client, 'http://media.example.com', 'secret', live)
  expect(alert).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it.each(['https://media.example.com', 'http://192.168.1.10:8080', 'http://nas.tail1234.ts.net'])('sends to %s without asking', async (serverURL) => {
  const alert = jest.spyOn(Alert, 'alert')
  const { fetcher, client } = server(serverURL)
  await expect(sendPassword(client, serverURL, 'secret', live)).resolves.toBe(true)
  expect(alert).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('sends nothing for what has ended, and reports a password that went out as not connected once it ends', async () => {
  const { fetcher, client } = server('https://media.example.com')
  const ended = new AbortController()
  ended.abort()
  await expect(sendPassword(client, 'https://media.example.com', 'secret', ended.signal)).resolves.toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
  const leaving = new AbortController()
  fetcher.mockImplementationOnce(async () => {
    leaving.abort()
    return new Response(null, { status: 204 })
  })
  await expect(sendPassword(client, 'https://media.example.com', 'secret', leaving.signal)).resolves.toBe(false)
  expect((fetcher.mock.calls[0] as unknown[])[1]).toMatchObject({ signal: leaving.signal })
})
