import { redact } from '@/player/vlc-engine'

jest.mock('expo-libvlc-player', () => ({ LibVlcPlayerView: () => null }))

describe('redact', () => {
  it('keeps the access token out of libVLC messages', () => {
    const message = redact("VLC is unable to open the MRL 'https://jf.example/Videos/1/stream?static=true&api_key=jf_secret'. Check the log for details.")
    expect(message).toBe("VLC is unable to open the MRL 'the stream'. Check the log for details.")
  })
})
