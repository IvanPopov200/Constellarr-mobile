import LibVlcPlayer, { LibVlcPlayerView, type LibVlcPlayerViewRef, type MediaTracks } from 'expo-libvlc-player'
import { useEffect, useImperativeHandle, useRef } from 'react'

import type { EngineProps, PlayerTrack } from '@/player/engine'

// The default cache is tuned for local files and stutters over a network.
const options = ['--network-caching=1500']

const track = ({ id, name, language, selected }: { id: number; name: string; language: string; selected: boolean }): PlayerTrack => ({
  id,
  label: name.trim() || `Track ${id}`,
  language,
  selected,
})

// libVLC names the address it failed to open, and stream addresses carry the access token.
export const redact = (message: string) => message.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, 'the stream')

// libVLC lists a selected-when-off "Disable" entry as track -1; the screen offers its own Off.
const real = ({ id }: { id: number }) => id !== -1

export function VlcEngine({ ref, style, source, startPosition, paused, rate, fit, audioTrack, subtitleTrack, externalSubtitles, metadata, ...on }: EngineProps) {
  const player = useRef<LibVlcPlayerViewRef>(null)
  const length = useRef(0)
  const time = useRef(0)
  const mounted = useRef(false)
  // The wrapper stops the player after an error, and nothing else here stops it, so a stop without an error is the end.
  const failed = useRef(false)
  const fail = (message: string) => {
    failed.current = true
    on.onError?.(redact(message))
  }

  useImperativeHandle(ref, () => ({
    seek: (seconds) => void player.current?.seek(Math.max(0, Math.round(seconds * 1000))),
    enterPictureInPicture: async () => player.current?.startPictureInPicture(),
  }))

  useEffect(() => {
    // The first run is the load itself, which autoplay already decides.
    if (mounted.current) void (paused ? player.current?.pause() : player.current?.play())
    mounted.current = true
  }, [paused])

  const tracks = (event: MediaTracks) => on.onTracks?.({ audio: event.audio.filter(real).map(track), subtitles: event.subtitle.filter(real).map(track) })

  return (
    <LibVlcPlayerView
      ref={player}
      style={style}
      source={source}
      options={options}
      time={Math.round((startPosition ?? 0) * 1000)}
      autoplay={!paused}
      rate={rate}
      contentFit={fit}
      tracks={{ audio: audioTrack, subtitle: subtitleTrack === 'off' ? -1 : subtitleTrack }}
      slaves={externalSubtitles?.map(({ uri, selected }) => ({ type: 'subtitle' as const, source: uri, selected }))}
      metadata={metadata && { title: metadata.title, artist: metadata.subtitle, artworkURL: metadata.artworkURL }}
      playInBackground
      pictureInPicture
      onFirstPlay={({ media }) => {
        length.current = media.length
        on.onDuration?.(media.length / 1000)
      }}
      onESAdded={tracks}
      onESDeleted={tracks}
      onESSelected={tracks}
      onTimeChanged={({ value }) => {
        time.current = value
        on.onProgress?.(value / 1000)
      }}
      onPositionChanged={({ value }) => {
        // Some containers report no length; the position fraction still gives it away.
        if (length.current === 0 && value > 0) on.onDuration?.(time.current / value / 1000)
      }}
      onBuffering={({ value }) => on.onBuffering?.(value < 1)}
      onPlaying={() => {
        on.onBuffering?.(false)
        on.onPlayingChange?.(true)
      }}
      onPaused={() => on.onPlayingChange?.(false)}
      onStopped={() => {
        if (!failed.current) on.onEnded?.()
      }}
      onEncounteredError={({ message }) => fail(message)}
      onDialogDisplay={({ type, text }) => {
        // The user chose this server, so its certificate question is accepted; there are no credentials to offer a login.
        if (type === 'question') void player.current?.postAction(1)
        else if (type === 'login') void player.current?.dismiss()
        else if (type === 'error') fail(text)
      }}
    />
  )
}

VlcEngine.supportsPictureInPicture = () => LibVlcPlayer.isPictureInPictureSupported()
