import * as SecureStore from 'expo-secure-store'

import { loadConnection, SavedAddressRefused } from '@/session/storage'

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }))

const stored = (connection: object) => jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify(connection))

it('loads a saved connection in the spelling it will be contacted at', async () => {
  stored({ serverURL: 'HTTP://NAS:8080/media%2Earchive/', token: 'ctlr_abc', minted: true })
  await expect(loadConnection()).resolves.toEqual({ serverURL: 'http://nas:8080/media.archive', token: 'ctlr_abc', minted: true })
})

// A proxy may route /media;archive elsewhere, so the token goes only to the escaped route it was saved for.
it('keeps an escaped reserved character of a saved address escaped', async () => {
  stored({ serverURL: 'http://nas/media%3barchive', token: 'ctlr_abc', minted: true })
  await expect(loadConnection()).resolves.toMatchObject({ serverURL: 'http://nas/media%3Barchive' })
})

// An older version saved addresses unchecked; Android would send /old/../media as /media, with the token.
it.each(['http://nas/old/../media', 'http://nas/a%2Fb', 'nas:8080', 42])('refuses the saved address %j before anything is sent to it', async (serverURL) => {
  stored({ serverURL, token: 'ctlr_abc', minted: true })
  await expect(loadConnection()).rejects.toBeInstanceOf(SavedAddressRefused)
})
