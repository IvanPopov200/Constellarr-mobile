import { useEffect, useRef, useState } from 'react'
import { AppState, ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { reportPlayback, type Playback } from '@/api/playback'
import { Notice } from '@/features/player/notice'
import { createReporter, enqueueReport } from '@/features/player/reporter'
import { SeekBar } from '@/features/player/seek-bar'
import { Engine, type EngineHandle, type PlayerTracks } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

// Offered when the original cannot play, in bits per second.
export const converted = 8_000_000

// Bits per second; undefined is the original file, which is always the default.
export const qualities = [
  { label: 'Original file', value: undefined },
  { label: 'Converted, 20 Mbps', value: 20_000_000 },
  { label: 'Converted, 8 Mbps', value: 8_000_000 },
  { label: 'Converted, 3 Mbps', value: 3_000_000 },
]

type Props = {
  playback: Playback
  start: number
  quality?: number
  onQuality: (quality: number | undefined, position: number) => void
  onRetry: (position: number) => void
  onClose: () => void
}

type Panel = 'audio' | 'subtitles' | 'quality'

export function PlaybackView({ playback, start, quality, onQuality, onRetry, onClose }: Props) {
  const engine = useRef<EngineHandle>(null)
  const insets = useSafeAreaInsets()
  const [reporter] = useState(() => createReporter((event, state) => void enqueueReport((signal) => reportPlayback(playback, event, state, signal)), start))
  const [paused, setPaused] = useState(false)
  const [position, setPosition] = useState(start)
  const [duration, setDuration] = useState(playback.duration)
  const [tracks, setTracks] = useState<PlayerTracks>({ audio: [], subtitles: [] })
  const [audioTrack, setAudioTrack] = useState<number>()
  const [subtitleTrack, setSubtitleTrack] = useState<number | 'off'>()
  const [started, setStarted] = useState(false)
  const [waiting, setWaiting] = useState(true)
  const [failed, setFailed] = useState(false)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [scrubbing, setScrubbing] = useState(false)
  const [controls, setControls] = useState(true)
  const [touched, setTouched] = useState(0)
  const [pictureInPicture, setPictureInPicture] = useState(Engine.supportsPictureInPicture)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => state === 'background' && reporter.flush())
    return () => {
      subscription.remove()
      reporter.stop()
    }
  }, [reporter])

  // Long enough to read the title, short enough that the controls are gone before they become part of the picture.
  useEffect(() => {
    if (!controls || paused || panel || scrubbing || !started) return
    const timer = setTimeout(() => setControls(false), 3800)
    return () => clearTimeout(timer)
  }, [controls, paused, panel, scrubbing, started, touched])

  const wake = () => {
    setControls(true)
    setTouched((count) => count + 1)
  }
  const act = (action: () => void) => {
    action()
    wake()
  }

  const seek = (seconds: number) => {
    const to = Math.max(0, duration > 0 ? Math.min(seconds, duration - 1) : seconds)
    engine.current?.seek(to)
    setPosition(to)
    setWaiting(true)
    reporter.seeked(to)
  }

  const fail = () => {
    reporter.failed()
    setFailed(true)
  }

  const ended = () => {
    // A stream that drops mid-film also ends; only the real end closes the player.
    if (!started || (duration > 0 && position < duration - 30)) return fail()
    reporter.ended(Math.max(position, duration))
    onClose()
  }

  const subtitlesOff = !tracks.subtitles.some((track) => track.selected)
  const options = {
    audio: tracks.audio.map((track) => ({ key: track.id, label: track.label, selected: track.selected, choose: () => setAudioTrack(track.id) })),
    subtitles: [
      { key: 'off', label: 'Off', selected: subtitlesOff, choose: () => setSubtitleTrack('off') },
      ...tracks.subtitles.map((track) => ({ key: track.id, label: track.label, selected: track.selected, choose: () => setSubtitleTrack(track.id) })),
    ],
    quality: qualities.map(({ label, value }) => ({ key: label, label, selected: value === quality, choose: () => value !== quality && onQuality(value, position) })),
  }
  const titles = { audio: 'Audio', subtitles: 'Subtitles', quality: 'Quality' }
  const edges = { paddingLeft: insets.left + space.lg, paddingRight: insets.right + space.lg }

  return (
    <View style={styles.root}>
      <Engine
        ref={engine}
        style={StyleSheet.absoluteFill}
        source={playback.source}
        startPosition={start}
        paused={paused}
        audioTrack={audioTrack}
        subtitleTrack={subtitleTrack}
        externalSubtitles={playback.externalSubtitles.map(({ uri }) => ({ uri }))}
        metadata={{ title: playback.title, subtitle: playback.subtitle, artworkURL: playback.artworkURL }}
        // Jellyfin's runtime wins; a converted stream reports only what the transcoder has made so far.
        onDuration={(seconds) => setDuration((known) => (known > 0 ? known : seconds))}
        onTracks={setTracks}
        onProgress={(seconds) => {
          if (!reporter.tick(seconds)) return
          setPosition(seconds)
          setWaiting(false)
        }}
        onPlayingChange={(playing) => {
          // Lock-screen and Picture in Picture controls pause the engine directly, so the screen follows it.
          setPaused(!playing)
          if (playing) {
            setStarted(true)
            setWaiting(false)
            reporter.start()
          }
          reporter.paused(!playing)
        }}
        onEnded={ended}
        onError={fail}
      />

      <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={controls ? 'Hide controls' : 'Show controls'} onPress={() => (controls ? setControls(false) : wake())} />

      {/* libVLC reports buffering all through healthy playback, so the spinner follows the clock instead. */}
      {waiting && !paused && !failed ? <ActivityIndicator style={StyleSheet.absoluteFill} size="large" color={colors.foreground} pointerEvents="none" /> : null}

      {controls && !failed ? (
        <View style={[StyleSheet.absoluteFill, styles.scrim]} pointerEvents="box-none">
          <View style={[styles.bar, edges, { paddingTop: insets.top + space.md }]}>
            <Control label="Close" glyph="✕" onPress={onClose} />
            <View style={styles.titles}>
              <Text variant="heading" numberOfLines={1}>
                {playback.title}
              </Text>
              {playback.subtitle ? (
                <Text variant="label" tone="mutedForeground" numberOfLines={1}>
                  {playback.subtitle}
                </Text>
              ) : null}
            </View>
            {tracks.audio.length > 1 ? <Control label="Audio" onPress={() => act(() => setPanel('audio'))} /> : null}
            {tracks.subtitles.length > 0 ? <Control label="Subtitles" onPress={() => act(() => setPanel('subtitles'))} /> : null}
            <Control label={quality === undefined ? 'Original' : 'Converted'} onPress={() => act(() => setPanel('quality'))} />
            {pictureInPicture ? (
              <Control label="Picture in Picture" glyph="PiP" onPress={() => void engine.current?.enterPictureInPicture().catch(() => setPictureInPicture(false))} />
            ) : null}
          </View>

          <View style={styles.middle} pointerEvents="box-none">
            <Control label="Back 10 seconds" glyph="−10" onPress={() => act(() => seek(position - 10))} />
            <Control label={paused ? 'Play' : 'Pause'} glyph={paused ? '▶︎' : '❚❚'} large onPress={() => act(() => setPaused(!paused))} />
            <Control label="Forward 10 seconds" glyph="+10" onPress={() => act(() => seek(position + 10))} />
          </View>

          <View style={[edges, { paddingBottom: insets.bottom + space.md }]}>
            <SeekBar position={position} duration={duration} onScrub={setScrubbing} onSeek={(seconds) => {
                seek(seconds)
                wake()
              }} />
          </View>
        </View>
      ) : null}

      {panel ? (
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} accessibilityLabel="Close menu" onPress={() => setPanel(null)}>
          <View style={[styles.panel, { paddingTop: insets.top + space.md, paddingRight: insets.right + space.md }]} onStartShouldSetResponder={() => true}>
            <Text variant="section" tone="mutedForeground">
              {titles[panel]}
            </Text>
            <ScrollView>
              {options[panel].map(({ key, label, selected, choose }) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [styles.option, pressed && styles.pressed]}
                  onPress={() => {
                    choose()
                    setPanel(null)
                  }}>
                  <Text style={styles.optionLabel}>{label}</Text>
                  {selected ? <Text>✓</Text> : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      ) : null}

      {failed ? (
        <Notice
          style={[StyleSheet.absoluteFill, styles.failed]}
          title={quality === undefined ? 'This file did not play on this phone' : 'The converted stream did not play'}
          note={
            quality === undefined
              ? 'Jellyfin can convert it to a stream every phone plays. That takes work on the server and lowers the picture quality.'
              : 'Check that this phone can reach your Jellyfin server, then try again.'
          }
          actions={[
            ...(quality === undefined ? [{ label: 'Play a converted stream', onPress: () => onQuality(converted, position) }] : []),
            { label: 'Try again', onPress: () => onRetry(position) },
            { label: 'Close', onPress: onClose },
          ]}
        />
      ) : null}
    </View>
  )
}

function Control({ label, glyph, large, onPress }: { label: string; glyph?: string; large?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.control, large && styles.large, pressed && styles.pressed]}>
      <Text variant={large ? 'mediaTitle' : 'section'}>{glyph ?? label}</Text>
    </Pressable>
  )
}

// The player is film, not a page: its overlays darken the picture rather than use a surface colour.
const scrim = 'rgba(0,0,0,0.45)'

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scrim: { backgroundColor: scrim, justifyContent: 'space-between' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  titles: { flex: 1, paddingHorizontal: space.sm },
  middle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xxl },
  control: { minWidth: 44, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  large: { minWidth: 72, minHeight: 72 },
  pressed: { opacity: 0.6 },
  backdrop: { backgroundColor: scrim, alignItems: 'flex-end' },
  panel: { width: 320, maxWidth: '80%', height: '100%', gap: space.sm, paddingLeft: space.md, backgroundColor: colors.raised },
  option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  optionLabel: { flex: 1 },
  failed: { backgroundColor: colors.background },
})
