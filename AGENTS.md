# Constellarr mobile

## What we are building

The phone app for Constellarr runs on Android and iOS from one codebase. It
connects to one Constellarr server and the Jellyfin server behind it.

Mobile and TV are companion apps. People use them to find and watch media,
request titles, review and approve requests, and monitor activity. All
configuration and maintenance belong exclusively in the main Constellarr web
app, even for administrators. This includes all Constellarr Cloud settings
and individual personalization choices. Companions can show recommendations
already enabled in the main app.

Manual release selection, download controls and deleting media are the
exceptions. People with permission can search for releases and confirm a specific
download, pause or manage transfers (including per-torrent seeding limits), and
adjust the global download speed cap and weekly schedule without changing other
server settings. They can also delete a movie, episode or subtitle file, and remove
a movie, series, artist or album with or without its files. Deletion is permanent,
so each one is confirmed with what is lost named.

The app has its own video player. People keep MKV, HEVC, AV1, DTS, TrueHD, PGS,
and ASS in a self-hosted library, and the platform players cannot open most of
it, so playback uses libVLC and plays the original file wherever the device can
decode it. Asking the server to transcode is the fallback, never the default.

The server is the product; this app is a way to hold it. Server behaviour that
makes the phone experience worse is a server task, not something to work around
here: see Server changes below.

## Version 0.1

Home, Explore, Library with playback, Music, and Activity (downloads, requests,
and the calendar). Offline downloads, widgets, and push notifications come later.

## Decisions

Agreed with the owner. The player engine alone is provisional until it passes
the acceptance list in `docs/PLAYER.md`.

- Expo SDK 58 (React Native 0.88, New Architecture, Hermes) with TypeScript in
  strict mode, Expo Router with native tabs, and the React Compiler.
- Development builds only. The app has native code, so Expo Go cannot run it.
  `android/` and `ios/` are generated and untracked; native settings live in
  `app.json` and config plugins.
- Player: two engines in `src/player`. Films and episodes use `expo-libvlc-player`
  (libVLC 4 on both platforms) behind the `PlaybackEngine` seam; music uses
  `react-native-nitro-player` (AVQueuePlayer, Media3) behind the `MusicEngine`
  seam, patched with `patch-package`. See `docs/PLAYER.md` for why, what each
  seam promises, and what would make us replace an engine.
- Server state: TanStack Query, keyed by server area. The server's change event
  stream (`GET /api/v1/events`) marks affected queries stale; live screens poll
  only while that stream is down, and nothing polls in the background. Local
  state stays in React; add a store only when a screen needs one. See
  `docs/ARCHITECTURE.md`.
- Updates: JavaScript-only changes reach phones over the air through
  `expo-updates`, signed and served from our own server; native changes need a
  store build. A GitHub pre-release goes to testers and a full release to everyone,
  so never create one as a test. Record every released build in `ota/builds.json`.
  See `docs/UPDATES.md`.
- Credentials: the server address and device token live in the platform
  keystore through `expo-secure-store`, and nowhere else.
- Styling: `StyleSheet` with the tokens in `src/theme/tokens.ts`, which mirror
  the web app's tokens. Dark only, like the web app.
- Design: `Constellarr/docs/DESIGN.md` is the design language. The old Swift app
  (`Constellarr-iOS`) is a reference for phone layouts, interaction details, and
  hard-won player behaviour, not for colours or type.
- npm, like the main repository.

## Expo changes every release

Do not write Expo, EAS, or React Native API calls from memory. Read the `expo`
major version in `package.json`, then the matching docs at
`https://docs.expo.dev/versions/v<major>.0.0/`; `https://docs.expo.dev/llms.txt`
indexes every page, and any page is available as Markdown by appending `.md`.
Add packages with `npx expo install <package>` so versions match the SDK.

## Layout

```
src/app/            routes only; each file re-exports a screen from src/features
src/features/<area> screens, components, hooks, and queries of one product area
src/api/            typed client for the Constellarr API, one file per server area
src/player/         the video and music seams and their engine adapters
src/session/        server address, device token, and the signed-in user
src/ui/             design-system primitives shared by every feature
src/theme/          tokens mirrored from the web app
ota/                publishing over-the-air updates, and the released builds that take them
docs/               lasting documentation
```

- A feature imports from `api`, `session`, `player`, `ui`, and `theme`, never
  from another feature. Something two features need moves down into `ui` or `api`.
- Only `src/player` imports a player library. Screens render `Engine` from
  `@/player` and speak seconds.
- Types in `src/api` mirror the Go structs and the web client in
  `Constellarr/frontend/src/lib/*-api.ts`. Read the handler before adding one.
- The tabs share one stack, `src/app/(tabs)/(home,explore,library,music,activity)`,
  so a detail screen opens inside whichever tab pushed it. Link to shared screens
  with `routes` from `src/ui/routes.ts`. `docs/ARCHITECTURE.md` maps every route,
  primitive, and query key to its owner.
- Tests sit beside the code as `*.test.ts(x)`.

## Server changes

`Constellarr` is the server this app talks to; nothing in it is fixed. When an
endpoint is missing, awkward for a phone, or a concept is wrong, do not paper
over it in the app. Open an issue in Plane (workspace `constellarr`, project
`Constellarr` / `CONST`) labeled `core` (plus `mobile` if both sides need
coordinated work), describing what the app needs and why, label it `ready` when
an agent could start without asking and `needs-input` when the owner must decide,
and build against the agreed shape.

## Repository workflow

- Start each feature or fix on a plain, descriptive branch from the latest `main`.
- Make focused, meaningful commits with clear messages, and push the branch after
  each one so durable progress is on the remote.
- When the work is complete and the checks pass, merge into the latest `main`
  and push.
- Issue tracking lives in Plane (workspace `constellarr`, project `Constellarr` /
  `CONST`), with this repository tagged `mobile`. Move an issue to `In Progress`
  when starting work, swap `ready` for `needs-input` with a comment if an owner
  decision is needed, reference the issue ID (e.g. `CONST-12`) in commits or PRs
  when relevant, and move it to `Done` with a link to the change after merging.
- Keep temporary plans, checklists, scratch notes, and status logs untracked.
- Dependencies, generated native projects, build output, and credentials stay
  untracked.

## Public repository rules

- No assistant, model, or tool attribution in repository content, commits, pull
  requests, release notes, or branch names.
- Never add co-authorship trailers or generated-by signatures. Use the configured
  Git identity and plain branch names without tool prefixes.
- Keep credentials, personal server details, private repository content, and real
  user data out of committed files, fixtures, screenshots, and logs.

## Implementation

- Finish the requested functionality or visual result with the fewest clear lines
  of code possible. Prefer deletion, reuse, and direct solutions.
- Code comments are single-line and explain only non-obvious intent.
- Add abstractions, dependencies, and configuration only when a concrete
  requirement justifies them. Prefer an Expo module to a third-party library.
- Render an explicit state for loading, empty, offline, signed out, and failed.
  Never show placeholder or invented data.
- A write that starts a download or deletes something asks first and says what
  it will do. Hide what the account's permissions do not allow; the server still
  enforces them.
- A stream URL carries an access token. Never log it, put it in an error, or pass
  it through a link or route parameter.
- Sizes are bytes, speeds bytes per second, durations seconds, instants ISO
  strings; format only where the value is shown.
- Use the status words and tones from `Constellarr/docs/DESIGN.md` unchanged.

## Verification

- `npm run check` runs the type check, lint, and tests; it must pass before a
  change is done. `npx expo-doctor` checks dependency and config health.
- Test logic with a contract or a corner case: API clients against stubbed
  `fetch`, parsing, formatting, permission gates, playback reporting. No coverage
  targets, no snapshots of markup, no tests of trivial components.
- Verify interface changes in the running app and say what was exercised and what
  was not. `docs/DEVICES.md` explains how to get the app onto an emulator or
  simulator, including ones on another machine. Player changes are verified on a
  real device against real files.
- `npx expo export --platform android --platform ios` proves the app bundles when
  no device is at hand; it proves nothing about native code.
