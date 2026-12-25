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
  stop for the end only as reporting below allows.
- `Playing` also means buffering has ended.
- A certificate question for the user's own server is accepted; a login dialog is
  dismissed, because there are no credentials to give it.
- The network cache is raised from the default, which is tuned for local files.

The screen, not the engine, owns the controls and their auto-hide, orientation
(through its route's screen options, so the navigator restores the previous one),
resume and start over, the quality choice, and reporting progress to Jellyfin on
a timer and immediately on pause, backgrounding, close, and the engine's first
clock sample after a seek. Reports go one at a time, so a late progress never lands
after a stop, and each has a ten-second deadline, so one hung request cannot hold
back the stop or the next start.

Reporting follows one rule, so it cannot be wrong about where the person was:

- The reported position is the engine's latest clock sample, never a seek target
  and never an estimate; before the first sample it is the resume point Jellyfin
  gave. Progress, the stop, and the resume point of a quality switch or retry all
  use it.
- A stop without an error is the end of the film, reported as the runtime so
  Jellyfin marks it played, only when the runtime is known, the last sample is
  within 30 seconds of it, and no seek (the load included) came after that sample.
  Any other such stop is taken for a dropped stream, which is a playback error.
- The screen shows a seek's target until the engine's next sample, then follows
  the engine; the spinner waits for that sample too.
- On a playback error the last sample goes out as progress, because Jellyfin
  ignores a `Failed` stop's position; after that only the `Failed` stop is sent.
- Jellyfin applies its own played threshold (90% by default) to any reported
  position, so rewinding past it and closing still marks the title watched, as
  Jellyfin's own clients do.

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

### Music

Music comes the same way. `GET /api/v1/music/albums/{id}/playback` and `GET /api/v1/music/artists/{id}/playback`
name the Jellyfin item of each track Jellyfin has, by the file's `path` and the track's id (`albumPlayback`,
`artistPlayback` in `src/api/music.ts`), and the sign-in is `/playback/session`, shared with films through
`src/api/jellyfin.ts` with every rule above: no redirects, the token never logged or put in a route, `maySendSecret`
before it first goes to Jellyfin, and the password step. Both answer 404 when Jellyfin has none of it and when the
server is too old to have the route, which the app cannot tell apart and says so. For about a minute after an import
Jellyfin is still adding the album, so the answer may be a 404 or a short list: it is never reused, each press asks
again, and the page says Jellyfin is still adding the songs it lacks.

The music belongs to one person on one server (`src/player/account.ts`). The provider hands the queue a way to make an
account per connection; the queue ends the last one when the connection changes, and when Jellyfin names another user
under the same connection the account ends itself and the queue connects the next one in the same step, so favourites,
which follow the account's signal, start over for the new person.

A sign-in is only a candidate until Jellyfin has answered a first request under it (`/Users/Me`) with the id of the user it
belongs to; a redirect, a refusal, a server error, a page that is not Jellyfin's answer or an answer without an id refuses it,
and only a verified sign-in ever produces a stream address, on every path. A refused one is dropped, so trying again asks
Constellarr for a new one. Constellarr's sign-in, Jellyfin's first answer and the lookup of a press's songs each have ten
seconds and a message of their own: Jellyfin answers in milliseconds nearby and well within a second across the internet,
the time also covers a slow mobile network or a server waking up, as a report's deadline does, and the person gets a reason
instead of an endless spinner. A hold released while its check is out ignores the answer when it comes.

Each queue is a run (`createRun` in `src/player/music-queue.ts`): its hold on the sign-in, with its own answer to the "Not
encrypted" question, an abort signal tied to the account's, the entries and their unshuffled order, the order the engine
has confirmed and the changes still on their way to it, loudness and the volumes and hearts handed to the engine, the
renewal, the song to go back to, skipped songs and failures. A press is a pending run from the moment it is made, before its
songs are looked up: a later press, a clear, an account change, a pause (a film opening pauses music) or leaving the page
ends it, and the queue playing stays as it was. Songs added meanwhile join it, or the queue playing if it ends; with nothing
playing they start on their own when it failed or its page closed, and are dropped when the person moved on or paused.

The sinks are guarded, not the awaits. Everything a run does outside itself, an engine call, a request to Jellyfin, a
change to what the screen shows, a cache write or an address handed out, goes through `act`, which checks in the same tick
that the run is still the pending or current one and that its account lives; awaits may come back as late as they like,
and nothing begun for one queue lands in another or reaches another person's Jellyfin. Only `start` asks the engine to
play, and only while the person wants music: pressing play, a row or the play button wants it, and so does the engine
starting, unless a pause the app asked for is still on its way. A pause takes it back, the person's in the app and one from
outside: the lock screen, the notification, unplugged headphones, a call. The library names those itself (`onSilenced`), also
when nothing was playing; one ends a press still on its way and every play still waiting in the adapter, so nothing asked for
before starts through the speaker afterwards. The library's own pause after songs failed is nobody's wish and changes nothing,
so a renewed sign-in or a conversion plays on.

Engine events are taken only for the queue on the engine; a queue that was replaced or cleared stays known to the reports
until the engine has finished replacing it, and a removed song until the engine has taken it out, so a song the engine
still played is closed. When the engine refuses a change to the queue, the queue becomes what the engine has, its
confirmed order with the changes still on their way, back on the song the engine is on, and says so; a queue the engine
did not take at the start is not shown, and the press says why. Only `QueueLostError`, from whichever call, clears the
queue it was made for, and the person is told why, as they are when an account change clears it; a press on its way starts
all the same. The adapter gives the queue up only when it cannot know what the library holds: a load, a clear or a failed
song's replacement that broke off, a call that never answered, or a reorder refused part of the way.

`src/player/music-interleavings.test.ts` runs the real queue, reports and engine adapter on the native fake and a fake
Constellarr and Jellyfin. A seeded generator picks the order in which every held call settles, the platform, and random
presses and events between them: playing, tapping songs and queue rows, adding, removing, moving, shuffle, repeat, seeking,
pausing from the app, a film or the system, leaving the page mid-press, failed lookups, failing songs, refused native and
engine calls, expired tokens, redirects, 403s, login pages, another user behind the same connection, a declined "Not
encrypted" question, and sign-outs between single microtasks. Music plays in virtual time, so songs end, repeat and count.
A small model of what the person asked for (the songs, their order, the order shuffle returns to, silence or not, whose
music) is compared with the app at every step, and at rest the engine must hold the app's queue and play only when wanted.
A press must start with its songs on the one chosen or say why not, an addition must land where it was asked for or say why
not, and a queue may be cleared only for a refusal that could have changed it.
Every request and address must carry a verified token for its own server and a live account. At the end each listen long
enough must have counted once and no shorter one, every start has its stop, every conversion that played has its end, and
nothing plays or stays saved after signing out. The run prints how often each outcome happened and fails when one never did.
`MUSIC_RUNS` runs more and `MUSIC_SEED` replays the runs up to a seed with a trace; `MUSIC_SLOW` lets time pass the
engine's ten-second deadline for a native call.

The library already names each file's `format` and whether it is `lossless`, so the stream is chosen without asking:
`playsOriginal` is one table of what each platform's engine opens, and those files play from
`/Audio/{item}/stream?static=true`. Anything else Jellyfin converts as HLS from `/Audio/{item}/main.m3u8`, the one
converted form with an exact length that seeks (a progressive conversion answers `Accept-Ranges: none` with no
length): lossy sources to AAC in MPEG-TS, lossless ones to FLAC in fMP4, the only container that carries FLAC in HLS.
MPEG-TS keeps absolute timestamps when a seek past what Jellyfin has converted restarts the conversion; fMP4's start
again at zero then. Jellyfin 10.11 converts far faster than real time, so for songs the restart is rare, but the
device check has to cover a far seek straight after starting a converted lossless song. Each conversion names its
own `playSessionId`, unique across launches, and an original file names none: Jellyfin answers a request naming a
play session it knows with that session's stream, whatever item it asks for. The lock screen's artwork is
`/Items/{item}/Images/Primary`, which needs no token.

Plays land on the person's Jellyfin account through the same `/Sessions/Playing*` reports as films, in the same
one-at-a-time queue (`enqueueReport` in `src/api/playback.ts`), so a song's stop never lands after the next song's start.
`src/player/music-reports.ts` drives them from the engine's own events (track, state, clock), never from a timer, so they
continue with the screen locked. Jellyfin 10.11 counts a song differently from a film, as measured on the rig:

- The start report alone adds one to `PlayCount`, sets `LastPlayedDate` and marks it `Played`. Progress and stop never
  count again, except a stop without `PositionTicks`, which counts once more, so every report names a position.
- A progress or stop past 5% of the song (Jellyfin's minimum resume percentage) marks it `Played` even without a start.
  Below 5% nothing changes. A `Failed` stop changes no play data at all.
- A stop naming a `PlaySessionId` ends that conversion and deletes its files; nothing else does in good time.

So a song reports nothing until the person has listened to it for 30 seconds, or half of it when it is shorter than a
minute, the rule scrobblers use, so play counts agree with theirs and a skip never counts. Listening is the engine's clock
moving with the wall clock, counted only while playing and again from the first sample after each pause or resume; a seek, which the engine
marks, is not listening. Jellyfin then sees the start at that point, progress every ten
seconds and at once on pause and resume or soon after a seek lands, and the stop. A song left within six seconds of its end
(the engine samples its clock every second, every five on songs over an hour) is reported at its full length. A song left
before it counted sends nothing, except that a converted one sends a `Failed` stop naming its play session to end the
conversion. The clock going back from the end to the start, as repeat one and replaying a finished song do, ends the play
and begins a new one that counts again; a seek back does not, and neither does a rewind in a song of unknown length. A failure of a song further on in the queue leaves the playing
song's report alone. A song that fails before it counted never counts; one that fails after stops at the last position it
really reached, marked `Failed`, once playback leaves it or stops on it. Going back to a failed song, as the queue does after renewing the sign-in or converting it, carries on the
same listen: it counts once it reaches the threshold in total, and one that already counted reopens its session with
progress alone, since every start counts. Only such a return continues a listen; the same song played again later is a new one. Each report signs in with the sign-in current when it is sent, so a
renewal in the middle of a song applies to its later reports, and a song keeps the sign-in it began under after the queue is
cleared or the person signs out, so its stop still goes out. Other clients see a song in Jellyfin's Now Playing only once it
has counted; that is the price of not counting skips.

Songs from different albums play at one loudness, always, with no setting. Jellyfin measures songs and albums (EBU R128)
and returns `NormalizationGain`, the decibels that bring each to -18 LUFS; on the rig, Loud Room measures -7.4 LUFS with
ffmpeg and Jellyfin gives -10.6. The queue asks `/Items?ids=` (`audioItems` in `src/api/jellyfin.ts`, whose `UserData` also
carries favourites) for what is queued, 100 songs a request starting from the first song played, then their albums, and
stores each batch with its albums at once. The first song waits for its batch's songs when the sign-in is new, and up to
300 ms for their albums, which took under 75 ms on the rig, sign-in included; a later answer reaches the songs still to come, and the playing one fades to its level over 1.5
seconds, in even decibel steps, rather than jumping. `src/player/loudness.ts` picks the gain: the album's for a song beside
its own album's songs in an unshuffled queue, so an album keeps its quiet and loud passages and its volume never changes
inside it, and the song's own in a shuffled or mixed queue. The playing song keeps the level it started with when the queue
is rearranged around it; any other song whose level is no longer known, such as one without a gain of its own after its
album is shuffled, goes back to full volume. What was fetched or handed over for songs no longer queued is forgotten. A song without a measurement plays unchanged; the film player is not touched.

The engine can only turn down, so the reference is 4 dB above Jellyfin's: songs aim at -14 LUFS, the level most streaming
services normalize to. Most music mastered since the 1990s is louder than that and comes down by up to about 8 dB to meet
the rest, while the phone stays as loud as people expect; aiming at -18 would level more music but turn ordinary albums down
by 9 dB or more on a speaker that is already the limit. Music quieter than -14 LUFS, such as classical, jazz and older CDs,
plays at full volume and stays that much quieter than the rest; very quiet music, like the rig's Quiet Room at -37 LUFS,
stays very quiet, because raising it would need a limiter the engine does not have.

The seam carries a `volume` (0 to 1) on each `MusicTrack` and `setVolumes` for levels that arrive or change later. The
library has one volume for the whole player, so the adapter sets it before the first song plays and then when it learns of
each track change, only when the level differs: an album's gapless joins never see a call. Between albums the new level
lands one event round trip (the library's callback into JavaScript, then the native call) after the next song starts; that
delay has not been measured on a device yet.

### Favourites

A heart saves to the person's own Jellyfin account with `POST` and `DELETE /UserFavoriteItems/{item}` (Jellyfin 10.9 and
later, so 10.10 and 10.11 both have it; the older `/Users/{user}/FavoriteItems/{item}` still answers on 10.11). Each write
answers with the item's `UserData`, which becomes what the heart shows. Favourites are read from the `UserData` of
`/Items`: the queue's loudness question already carries it for queued songs and albums, so those are never asked again, an
album page asks for the rest of its songs and itself, and the Favourites view lists `filters=IsFavorite` songs and albums.
Jellyfin keeps no date for a favourite, so the list is by name. Its songs take `format` and `lossless` from the media
source: the audio codec, and the container for raw PCM (`wav` or `aiff`), with `wmav2` and the other WMA codecs as `wma`;
on the rig every file of Every Format gets the same name and losslessness Constellarr gives it.

The sign-in is the queue's while music is queued; otherwise a fresh one from Constellarr with every rule above. Nothing
the person did not press may ask them anything, so when that address would raise the "Not encrypted" warning, or
Constellarr needs the Jellyfin password, a page shows hearts without a state until a heart is pressed or music plays, and
the Favourites view offers a button that asks. A press on a heart without a state reads it first, then turns it.

Presses on one heart are decided in order, each from where the one before left it, so a heart without a state is read once
and two quick presses turn it twice. Writes for one item go one at a time; when its turn comes a write sends the latest
choice, or nothing if Jellyfin already holds it. Only the last press's failure puts the heart back and says so, and an
answer to a read that went out before a write settled cannot undo it.

Favourites belong to the account they were pressed for (`src/player/account.ts`). Every read and write captures
`queue.account()` and its sign-in when it starts: the queue's while music is queued, otherwise a hold of the account's own,
let go when the operation ends. It checks the account's `signal` after each await and hands it to fetch, and its pending
writes are kept in that account's books, not the cache's. Once the person signs out or switches, nothing begun for the last
account writes again, changes a heart or reports a failure. Clearing the queue is not signing out: a heart pressed just
before Clear saves with the sign-in it captured. The password step a press leads to carries the same account: its retry
runs for that account only, and a password submitted for it that answers after it ended turns no heart. When an account
that read or wrote ends, every heart, the Favourites list and each page's question start over, so another Jellyfin user
linked to the same Constellarr connection begins with nothing of the last one's.

The lock screen has the same heart: `setFavourites` on the seam says which queued tracks are favourites, and
`onFavourite` reports a press there with the state asked for, which saves with the queue's sign-in and, if Jellyfin
refuses, puts the button back and leaves a `notice`. The library calls it a notification button (`notificationButtons`
in `TrackPlayer.configure`, `setNotificationButtonState` per track, `onNotificationButtonPress`): Android shows a heart
toggle in the media notification and on the lock screen, among the first two extra buttons Android 13 and later show
beside previous, play and next; iOS has no custom lock-screen buttons, only the system's `like` command, which iOS 27 draws
as a star on the Lock Screen and in Control Center. A failed track that comes back under a fresh library id gets its state
again.

## The music engine

Music has its own engine because libVLC plays one file at a time: an album needs a queue the system plays from end to
end, gapless, with the screen locked and the app in the background, and lock-screen controls that change track. Music
plays through `react-native-nitro-player` (AVQueuePlayer on iOS, Media3 ExoPlayer on Android) behind
`src/player/music-engine.ts`, an app-wide object rather than a component, since music outlives every screen.
`src/player/nitro-music.ts` is the only file that imports it. It needs `react-native-nitro-modules` 0.36 or later, the
first that installs on React Native 0.88. Cast is off on both platforms; the iOS pod still links the Cast SDK.

The adapter owes these translations:

- One queue is one library playlist. Each queue entry has its own id, so the same song can be queued twice; a new queue
  is a new playlist, and the old one is deleted once the new one plays.
- The library saves its playlists and restores them at launch. The adapter deletes them at launch and on `clear`;
  the saved addresses carry the Jellyfin token, which the owner accepted.
- Its listeners cannot be removed, so each is registered once and fanned out to subscribers.
- Repeat is `off`, `Playlist` and `track` there; the end of the queue is `paused` with reason `end` on iOS and
  `stopped` with reason `end` on Android, and iOS reports `paused` and `buffering` after it, so `ended` holds until a
  track change or playback.
- An `arrange` is one reorder call per song out of place; 900 songs shuffled while playing took 205 ms on iOS and
  308 ms on Android without disturbing playback.
- The library keeps the address of the track it is on, so a failed track that playback stayed on comes back under a
  fresh id right after itself.
- It never says why playback failed, so the message is the adapter's own and names no address. After a failure the
  engine goes on by itself: Android's library does, and stops after three in a row; the patch below makes iOS do the
  same. A song whose clock stands still for 20 seconds while it should play also counts as failed: iOS opens some
  files it cannot decode and then waits forever, and a server that stops answering leaves either platform buffering.
  A phone that loses signal has usually buffered well ahead, so 20 seconds covers a reconnect after that, and
  Jellyfin's first converted segment arrives in seconds.
- Android adds 15-second skips to its notification unless told not to; songs change with next and previous.

Jellyfin serves an original file without checking the token, so an expired sign-in only ever breaks conversions; the
queue renews the sign-in when a song fails and replaces the addresses only when the token changed.

`patches/react-native-nitro-player+1.11.1.patch` is applied by `patch-package` on every install and fails the
install if the library version changes. Apple's FLAC decoder pads a file's last block with up to 93 ms of
silence, a gap between tracks; the patch ends each FLAC item at the file's precise length, and leaves HLS
conversions alone. AVQueuePlayer also drops a failed item without a word and could be left playing nothing, so the
patch has every item report its own failure and goes on to the next track that has not failed. Once playback runs,
the library stops AVQueuePlayer waiting for stalls, for gapless joins, and in that mode it halts for good when it
reaches a conversion that has not buffered yet, so the patch keeps it waiting while a conversion is queued. The library reports every pause
alike, so the patch names those that came from outside the app `user_action`, where they come in. After the end of
the queue AVQueuePlayer holds no item and ExoPlayer ignores play, so on both platforms the patch makes Play, or a tap on the
song the queue ended on, start that song again. The library's own log
lines printed stream addresses, token included, in debug builds; the patch takes the addresses out on iOS and prints
Android's playback errors by code, since their message can name the address. Both libraries
follow a redirect from Jellyfin's address, as libVLC does, with the same consequence for the token described above.

### What plays as the original file

Measured on the iOS 26.5 simulator and an Android 16 emulator, not yet on phones. The queue converts what fails
anyway, once, and remembers the format for the rest of the run.

| | iOS | Android |
| --- | --- | --- |
| FLAC 16-bit 44.1 kHz and 24-bit 96 kHz | yes | yes |
| ALAC, AAC, MP3, WAV | yes | yes |
| AIFF | yes | no |
| Opus (Ogg) | yes | yes |
| Vorbis (Ogg) | no, opened and never played | yes |
| WavPack, WMA | no | no |

### Gapless, measured

The rig's continuous album is five files cut from one chord, 100.0 seconds in all; the time is from the first
`playing` to `ended`, which includes the first track's start.

| | iOS simulator | Android emulator |
| --- | --- | --- |
| FLAC, before the patch | 100.43 s, 20.05–20.07 s between tracks | 100.10 s, 20.00–20.02 s |
| FLAC, with the patch | 100.12 s, 19.99–20.01 s | |
| MP3 320 | 100.14 s, 19.99–20.01 s | 100.11 s, 20.00–20.01 s |

### What it adds to the app

Measured on release builds: the Android arm64 APK grows by 6.4 MB (2.2 MB to download), of which the library's native
code is 4.1 MB, Nitro's 1.0 MB, and Media3 with the library's classes 1.0 MB. On iOS the library links 2.5 MB of code
and Nitro 0.3 MB, and its podspec always brings the Google Cast SDK, 3.5 MB of code and 2.4 MB of resources, though
Cast is turned off in `app.json`.

### Music acceptance

On one Android phone and one iPhone, in a release build, from a real Jellyfin server. Checked on the simulator and
emulator so far: gapless albums, queue edits during a song (none restarts it; removing the playing song moves on; a
song queued twice plays twice), background playback for minutes with track changes and progress, the Android
notification's controls, Now Playing contents on iOS, the film handover (afterwards iOS still shows the music in Now
Playing and plays it in the background), failures and recovery, and playing a finished queue again. Still for real
phones:

- The lock screen on iOS: title, artist and artwork shown, and play, pause, next, previous and scrubbing working there
  and from a headset (the simulator draws no lock-screen player).
- A phone call pauses and resumes; unplugging headphones pauses.
- An hour locked, and a switch from Wi-Fi to mobile data, do not stop the music.
- The format table above, and an audible check that FLAC and MP3 albums are gapless.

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
