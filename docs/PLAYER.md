# The player

The app plays the library itself instead of handing off to another app, and it
plays the original file. That needs an engine that opens what a self-hosted
library actually holds.

| | Platform players (AVPlayer, ExoPlayer) | libVLC |
| --- | --- | --- |
| H.264 or HEVC in MP4 | yes | yes |
| MKV | Android only | yes |
| AV1 | where the chip decodes it | yes, in software too |
| DTS, DTS-HD, TrueHD | no | yes |
| PGS, VobSub, styled ASS subtitles | partly on Android, no on iOS | yes |
| Audio and subtitle track switching | limited | yes |

Everything the platform players refuse, Jellyfin can transcode, at the cost of
minutes of server CPU and a worse picture for a file the phone could have played.

## Engine

`expo-libvlc-player` wraps libVLC 4 on both platforms (VLCKit on iOS,
`libvlc-all` on Android) as one Expo module with one API. It was chosen because
it is the only maintained cross-platform wide-codec player for React Native that
is installed rather than built: track selection, external subtitles, audio and
subtitle delay, Picture in Picture, background audio with lock-screen controls,
and the certificate dialog all come with it. It is MIT; libVLC is LGPL.

What we accept by choosing it:

- libVLC 4 is still pre-release on both platforms.
- The wrapper has one maintainer. It is a few thousand lines over a stable native
  API, so it can be patched or forked if it stalls.
- The engine most comparable apps settled on is mpv, not VLC. For React Native
  that currently means owning a native module, which is the thing this project
  set out not to do.

## The seam

`src/player/engine.ts` is the contract between the player screen and the engine,
and `src/player` is the only directory that imports a player library. The screen
renders `Engine` from `@/player`, speaks seconds, and never learns which library
is underneath. Replacing libVLC means writing one adapter file.

The adapter owes these translations, each of which has been got wrong before:

- libVLC speaks milliseconds; the seam speaks seconds.
- The start position is applied once, on load. Applying it again restarts the film.
- Some containers report no length. The position fraction then gives the duration,
  so `onDuration` can fire more than once and `0` means not yet known.
- Track lists arrive separately from the duration, and unnamed tracks are common,
  so a track without a name is labelled by its number.
- Subtitles off is track `-1`, which is different from leaving the default alone.
  libVLC also lists a `Disable` entry as track `-1`; the adapter drops it, because
  the screen offers its own Off.
- libVLC stops the player after an error, so a stop is the end of the film only
  when no error came first. A dropped stream stops it too, so the screen takes a
  stop for the end only near the runtime and never while a seek is unconfirmed,
  the load position included.
- `Playing` also means buffering has ended.
- A certificate question for the user's own server is accepted; a login dialog is
  dismissed, because there are no credentials to give it.
- The network cache is raised from the default, which is tuned for local files.

The screen, not the engine, owns the controls and their auto-hide, orientation
(through its route's screen options, so the navigator restores the previous one),
resume and start over, the quality choice, and reporting progress to Jellyfin on
a timer and immediately on pause, backgrounding, close, and a seek once the engine
confirms where it landed. Reports go one
at a time, so a late progress never lands after a stop, and each has a ten-second
deadline, so one hung request cannot hold back the stop or the next start. Only the
engine's confirmed clock is reported, so a seek that never lands cannot move the
resume point or mark the title watched, and a quality switch or retry resumes from it. A seek lands only on a sample near it that does not merely
carry on from the sample just before, which is how a seek libVLC ignored shows; a seek
too small to tell from the clock it left may land on either, and one that arrives after
the clock went quiet or stood still, as while buffering, lands however long that took.
Once a seek is five seconds old and none is pending, a sample that breaks from the clock is believed once the next one
follows on from it, which admits a lock-screen seek but never a lone stale sample. The
screen is kept apart from the report: for five seconds after a seek it shows only samples
near the seek or where it landed, since samples from before it are still arriving; after
that it follows any sample that carries on from the one before, so a seek that never
lands cannot freeze the timeline or leave the spinner up. Any stop, a close included,
while the load position or a seek is still unconfirmed reports the confirmed clock
marked `Failed` and is never the end of the film. After a playback error
nothing more is reported but a stop marked `Failed`, so Jellyfin neither moves the
resume point nor marks the title watched.

## Opening the player

Features open it with `router.push(playerHref({ kind: 'movie', id }))` or
`playerHref({ kind: 'episode', seriesId, episodeId })` from `@/player`. The route
carries Constellarr ids only; the player resolves the stream itself.

## Where the stream comes from

Constellarr hands the phone the signed-in account's Jellyfin session
(`GET /api/v1/playback/session`) and the title's Jellyfin item
(`GET /api/v1/movies/{id}/playback`, `GET /api/v1/tv/{id}/episodes/{episodeId}/playback`),
as agreed in Constellarr-backlog#15. The phone then talks to Jellyfin directly:
the item for the resume position, `PlaybackInfo` for the play session,
`/Videos/{id}/stream?static=true` for the original file, external subtitle files
as extra tracks, and `/Sessions/Playing*` for progress. Media addresses carry the
token as `ApiKey`, because Jellyfin 12 refuses the legacy `api_key`. Requests the app
sends to Jellyfin never follow a redirect: Android drops `Authorization` when one leaves
the origin but keeps `X-Emby-Authorization`, so a proxy's sign-in page would receive the
token. A redirect is a failure that names no address. Constellarr may be on https while
the Jellyfin address it hands over is plain http across the internet, so each load asks
before the token first goes to Jellyfin, with the same "Not encrypted" warning as a
password (`maySendSecret`); declining stops playback and says why, and a player closed in the meantime neither asks nor reaches Jellyfin. libVLC fetches the stream and
subtitle addresses itself and follows redirects, with no option to stop it; it sends no
token header, but the token in the query reaches a redirect's target whenever the
`Location` repeats the address, as a sign-in page's return link does. The app cannot
prevent that; it only reaches libVLC after the item and `PlaybackInfo` answered on the
same server without a redirect, so a proxy that guards the whole Jellyfin address fails
before a stream address exists. Those addresses are never logged. When Jellyfin's Quick Connect is off,
the session answers 409 with `passwordRequired`; the player then asks for the
person's Jellyfin password and sends it once with `POST /api/v1/playback/session`,
keeping it nowhere. The Original
request allows every container and codec, forbids conversion, and names the
item's own version as `MediaSourceId`, without which Jellyfin ignores the request
for no subtitle, so Jellyfin never swaps in a converted stream unasked. DVD and
Blu-ray folders are kept out of Original, because Jellyfin runs FFmpeg for them
even for a static stream; the player offers conversion instead. A converted stream is the same request
with a bitrate cap and a transcoding profile, offered when the original fails and
from the quality menu. Constellarr's error sentences are not shown in the player,
since they could quote an address; the player maps each failure to its own. `src/api/playback.ts` holds all of it.

## Acceptance

The engine is accepted on real hardware, one Android phone and one iPhone,
playing from a real Jellyfin server. Until every row passes on both, the engine
choice is provisional.

- H.264 MP4, HEVC 10-bit MKV, and AV1 MKV play without the server transcoding.
- DTS, DTS-HD, and TrueHD tracks are audible, and switching audio tracks works.
- SRT, styled ASS, and PGS subtitles render; switching and turning them off works.
- A 4K HEVC remux seeks in under two seconds on a local network.
- Resume starts at the saved position, and a seek lands where it was asked to.
- Picture in Picture and background audio work, with lock-screen controls.
- A server with a self-signed certificate plays without a prompt.
- An hour of playback neither drifts out of sync nor grows memory without bound.

## If libVLC fails acceptance

Write an mpv adapter behind the same seam: MPVKit on iOS and libmpv on Android,
starting from the MPL-2.0 module Streamyfin ships. That is a native module to
maintain, so it is the fallback and not the starting point.
