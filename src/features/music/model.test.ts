import { barShown, clearAsks, formatNote } from '@/features/music/model'

describe('barShown', () => {
  it('shows our bar only while something is queued, the keyboard is closed, and iOS has no accessory for it', () => {
    expect(barShown({ queued: true, keyboard: false, accessory: false })).toBe(true)
    expect(barShown({ queued: false, keyboard: false, accessory: false })).toBe(false)
    expect(barShown({ queued: true, keyboard: true, accessory: false })).toBe(false)
    expect(barShown({ queued: true, keyboard: false, accessory: true })).toBe(false)
  })
})

describe('formatNote', () => {
  it('names the file the phone plays as it is', () => {
    expect(formatNote({ format: 'flac', lossless: true, converted: false })).toBe('FLAC · Lossless')
    expect(formatNote({ format: 'mp3', lossless: false, converted: false })).toBe('MP3')
  })

  it('says what Jellyfin converts a file to, and that a lossless one stays lossless', () => {
    expect(formatNote({ format: 'wma', lossless: false, converted: true })).toBe('WMA · Jellyfin converts it to AAC for this phone')
    expect(formatNote({ format: 'wavpack', lossless: true, converted: true })).toBe('WAVPACK · Jellyfin converts it to FLAC for this phone, without loss')
  })
})

describe('clearAsks', () => {
  it('asks before clearing more than five songs', () => {
    expect(clearAsks(1)).toBe(false)
    expect(clearAsks(5)).toBe(false)
    expect(clearAsks(6)).toBe(true)
    expect(clearAsks(900)).toBe(true)
  })
})
