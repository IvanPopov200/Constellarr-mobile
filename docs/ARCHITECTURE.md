# Architecture

How the pieces every feature shares fit together. `AGENTS.md` has the rules;
this is the map.

## Primitives

Everything in `src/ui` follows `Constellarr/docs/DESIGN.md`. Use these rather
than building a local version.

| Need | Use |
| --- | --- |
| A scrolling page, with pull to refresh | `Screen` (`ui/screen`), `onRefresh={query.refetch}`; `top` says what is above it: a native bar, nothing (a tab's root), or buttons floating over artwork; `useTopInset` and `TopFade` give a `FlatList` page the same |
| A tab's title and its round buttons | `TabHeader`, `TitleSwitch` (`ui/tab-header`), `RoundButton` (`ui/round-button`); a tab's root has no native bar |
| A page that starts with artwork | `Hero` (`ui/hero`), `TitleHero` and `Plot` (`ui/title-hero`) for a film, series or episode; `useBackdrop` (`ui/backdrop`) finds a library title's wide picture |
| The glow of a cover behind a page | `Ambient` (`ui/ambient`) |
| A sheet over the page that opened it | `Sheet` with `sheetOptions` (`ui/sheet`) on a root route |
| A page the account may not see | `NoAccess` (`ui/access`) |
| Loading, empty, offline, forbidden, failed | `QueryView` (`ui/query-view`); `ErrorState` for a failure outside a query |
| Grouped rows with hairlines | `List`, `ListRow` (`ui/list`): one-line truncation, `wrap` for failures, `href` or `onPress` plus `chevron`; `menu` for a control of its own beside the row's button, so screen readers reach both; `ListItem` for rows of a `FlatList`; `plain` for rows straight on the page |
| A heading over a list or rail | `SectionHeader` (`ui/section-header`) |
| Artwork | `Poster` (`ui/poster`) with its rendered `width`; `posterGrid(width)` for grid columns |
| People and artists without artwork | `Avatar` (`ui/avatar`): initials in a circle |
| Movie, series, episode, album state | `StatusLabel` with `statuses.*` (`ui/status`); never write the words by hand |
| A title's or request's state | `movieStatus`, `seriesStatus`, `episodeStatus` (`ui/title-status`), `requestState` (`ui/request-status`): Library, Explore, and Activity say the same thing |
| Transfer and watch progress | `ProgressBar` (`ui/progress`), percent 0–100, `active` for orange: a running transfer is orange, what a person watched is white |
| What the person is watching or last played | `useWatching`, `progressOf` (`ui/watching`), `usePlayedAlbums`, `newAlbums` (`ui/music-library`) |
| What waits for the person | `useNeedsYou`, `headline` (`ui/needs-you`): the Activity badge, Home's line and Activity itself count the same things |
| Loading placeholders | `SkeletonRows`, `SkeletonPosters` (`ui/skeleton`) |
| View modes inside a page | `Segmented` (`ui/segmented`) |
| Filters | `ChipRow` (`ui/cinematic`) |
| Search | `SearchInput` (`ui/search-input`) in the page, behind a round button on a tab's root; `useSettled` (`ui/settled`) before asking a server |
| A note that must not be missed | `Callout` (`ui/callout`) |
| Secondary actions on a row, such as a track's Play next | `Menu` (`ui/menu`): an ellipsis that opens a sheet of rows; `action` sits beside its title |
| Position in a film or song | `SeekBar` (`ui/seek-bar`): seeks where the finger lifts and shows the target until the engine catches up; `note` puts the times under the bar on either side of it |
| A song's or album's heart | `FavouriteButton` (`ui/favourite-button`), on album pages, Now Playing and in a song's `Menu` as its `action`; `FavouriteMark` beside a favourite row |
| The Jellyfin password when Quick Connect is off | `JellyfinPassword` (`ui/jellyfin-password`), for the film player and music alike; its `signal` is the life of what asked, the account a heart was pressed for or the page or player that asked, and once it has aborted nothing is sent and nothing calls back |
| Delete, start a download, anything consequential | `confirm()` (`ui/confirm`): says what will happen, keeps a failure on screen |
| A notice the person must read, such as a sign-out that did not go as promised | `notify()` (`ui/confirm`): the native alert, or the browser's in the web build |
| Icons | `Icon` (`ui/icon`): name the SF Symbol and the Material Symbol; screen readers skip it, so its holder says what it means |
| Sizes, speeds, durations, dates | `ui/format`: `formatBytes`, `formatSpeed`, `formatDuration`, `formatDate`, `formatTime`, `formatRelative`, `formatClock` for a player's 4:05 |
| Buttons, text, fields, empty states | `Button`, `Text`, `TextField`, `EmptyState` |
| Personalized picks (Explore and Music) | `Recommendations` (`ui/recommendations`), reading `recommendations.ts` |

A screen names itself with `<Stack.Screen options={{ title }} />`. Long lists
(a whole library) render in a `FlatList`, not inside `Screen`.

**Calm by default.** Orange (`signal`) means live work or something that needs the
person, and nothing else. A title says its state only while it cannot simply be
played. Files, subtitles, history and releases of a title, and removing it, are in the Manage sheet
(`features/library/manage-screen.tsx`), one row away on every title page, so the
page itself is for watching and listening.

## Server state

Queries go through TanStack Query with the client from `useApi()`.

**Query keys** start with the server area they read, typed as `QueryRoot` in
`src/api/query-keys.ts`: `['movies', 'list']`, `['tv', 'detail', id]`,
`['downloads', 'queue']`, `['calendar', from, to]`. A key with another first
element does not type-check. Calendar, Explore, and Home keys start with
`calendar`, `explore`, and `home` even though they read several areas, and
`['artwork', type, imdbId]` holds a library title's wide picture, which no event changes.
Jellyfin's own data, read with the playback sign-in, starts with `playback`, which no change event refetches:
`['playback', 'favourite-marks']` is the one entry every heart reads, Jellyfin item id to favourite;
`['playback', 'favourites', 'list']` is the Favourites view and `['playback', 'favourites', 'items', ids]` a page's
question about its songs, both of which only feed the marks. `['playback', 'recent']` is what the person last played,
reset with the account and read again when a screen that shows it comes back (`useRecentlyPlayed`, `src/player/recent.ts`). `['music', 'playback']` maps Jellyfin albums to Constellarr's.

**Live updates.** `LiveProvider` (`src/session/live.tsx`) holds one
`GET /api/v1/events` stream open while the app is signed in and in front. Each
change event marks the roots in `staleAfter` stale, so whatever is on screen
refetches; `resync` and every reconnection refetch every root in `staleAfter`,
never `playback`, whose refetch would open a new play session. A query already loading, such as a
calendar window, finishes and is then refetched, never cancelled, while idle queries refetch at once (`refreshQueries` in `src/session/watch.ts`, which
pull to refresh uses too); only a deliberate reset, like Calendar's Today, cancels paging. To add a root
that should follow events, add it to `staleAfter`. A stream that answers
anything but `text/event-stream`, or sends nothing for 50 s (the server comments
every 20 s), is dropped and retried, so polling takes over.

- A screen that must stay current sets `refetchInterval: usePollInterval(ms)`:
  no polling while the stream is open, polling every `ms` while it is not.
- `useServerEvents(listener)` receives raw events. Downloads and Activity pass
  `progress` (percent, speed, time left per transfer) to `applyProgress` in
  `src/api/transfer-progress.ts`, which patches the cached transfer lists
  instead of refetching every second and reloads a list missing that transfer
  at most every 30 s. Both load those lists with its `transferLoaders`, which
  replay progress heard while a load was in flight.
- Polling and refetching stop in the background; returning to the app
  refetches stale queries.
- A 401 on any query or on the event stream makes the session check the token
  with `/auth/me`; a revoked token signs the phone out. A 403 on any query or
  write, and the stream's `account` and `signed-out` events (Constellarr-backlog#43),
  check it too, so sections the account lost are hidden. A write is heard only when it
  runs through `useMutation`, so every write does, even one a `confirm()` guards. Progress never patches a
  transfer list whose last load failed. Checks run one at a time, and a reason to
  check that arrives during one asks once more after it; credential changes are saved in order, and an answer about a connection
  that has since been replaced is ignored (`src/session/credentials.ts`). 401, 403, 404, and 400 are not retried.
- While `/auth/me` has not answered, `user` is null and `unreachable` says
  whether the last check failed; it is asked again when the app returns to the
  front and each time the event stream opens.

## Deleting

Deleting lives in the Manage sheet: a bin beside each file and subtitle (`DeleteButton` in
`features/library/removal.tsx`) and "Remove from library" (`RemoveTitle` in `remove-title.tsx`), which leaves files
alone unless the person turns on "Also delete its files from disk". Every one goes through `confirm()` with the name of
what is lost, that it cannot be undone, and that a seeding torrent keeps its own copy.

- Servers before v0.1.0-alpha.20 cannot delete one file and move the files of a removed title to a recycle folder.
  `useErasesFiles` reads the version from `GET /operations/about` each time a sheet opens, and until it is known to be
  new enough only removal that leaves the files is offered. Reading it needs `monitoring.read`, so an account with
  `library.write` but without that permission never sees permanent deletion.
- A removal refetches every root in `staleAfter` for its area, subtitles and requests, whether it worked or not. It
  then closes the sheet and the pages of that title under it (`useLeaveRemoved` in `ui/navigation`).
- Songs whose files were deleted leave the queue, the playing one last, so music goes on with what is left. A film or
  episode cannot be playing on this phone while its sheet is open, since the player covers the app.

## Music

One queue plays music for the whole app: `MusicProvider` (`src/player/music.tsx`) sits in the root layout, above the
routes, so music outlives every screen. `useMusic()` gives what is queued (`queue`, `index`, `current`, `state`,
`shuffle`, `repeat`, `notice`) and the controls; `useMusicProgress()` gives position and duration on their own, so
nothing else renders with the clock. A screen hands over `Song`s, which carry the Constellarr album and artist ids
for links and the Jellyfin item and file format for the stream; `albumSongs` in `features/library/music.ts` builds
them from an album and its `albumPlayback`. The logic lives apart from React in `src/player/music-queue.ts`, tested
against a fake engine; `src/player/music-engine.ts` is the seam to the engine.

- It holds the Jellyfin sign-in only while something is queued, so the "Not encrypted" question comes once per
  queue and again only if Jellyfin's address changes.
- Shuffle keeps the current song and shuffles what follows it; turning it off restores the order around it. Play next
  and Add to queue land where asked in both orders.
- A failing song first gets a fresh sign-in and the engine resumes it where it was; one that still fails is skipped
  with a `notice`, and three failures in a row stop playback.
- Signing out, or switching server or account, clears the queue and the engine. Opening the film player pauses music.
- The mini player (`features/music/mini-player.tsx`) shows on every tab while something is queued. On iOS 26 and later it is
  the tab bar's `NativeTabs.BottomAccessory`, which iOS mounts once per placement, so it holds no state of its own; elsewhere
  `MusicBar` sits under each tab's stack in the shared tab layout, so the stack and every list in it end above the bar, and it
  hides while the keyboard is up. `MusicBar` also shows the queue's `notice` on every platform until dismissed, and the screen
  in front announces it to screen readers.
- Now Playing and its queue are one sheet over the tabs (`/now-playing`, `features/music`). Its album and artist links close
  the sheet and push the page onto the tab underneath. The sheet closes itself when the queue empties.
- The Music tab leads with the albums the person last played, which Jellyfin knows from every player they use: the songs
  played last, grouped into albums and matched to Constellarr's through `GET /music/playback`. Reading them never asks for a
  password or a warning; where that would be needed the tab leads with the newest albums instead.
- Favourites are the person's own on Jellyfin, so other Jellyfin apps and Constellarr's recommendations see them. Every heart
  reads one TanStack Query entry of marks by Jellyfin item (`src/player/favourite-marks.ts`), so a song shows the same heart on
  its album page, in its menu, in Favourites, on Now Playing and on the lock screen. Jellyfin's answers feed it from the queue
  (`reading`), a page (`useFavouriteMarks`) and the Favourites view; a press changes it at once and saves with one write per
  item at a time, the latest choice winning, and puts it back with a message when Jellyfin refuses. The album page marks the
  playing song by its Jellyfin item, so a song started from Favourites, which names no Constellarr track, is marked there too.
  Music › Favourites shows only favourites Constellarr manages, linked through `GET /music/playback`, and says
  how many it leaves out.

## Signing in and out

- Before a password, pairing code, or token, including the player's Jellyfin
  password and the Jellyfin token the player sends at each load, goes over `http://` to a host that is not private, loopback
  (`localhost` too), Tailscale (100.64/10, `*.ts.net`), or `.local`, the person
  must accept a "Not encrypted" warning each time (`maySendSecret` in
  `src/session/consent.ts`, which asks `sendsInTheClear` in `src/session/setup.ts`).
  The address is parsed once, and the same canonical form is shown, classified,
  and contacted. Like the web app's Connect a phone, the base path must be plain:
  each segment, decoded, must not be empty, `.` or `..`, or hold a separator or
  control character, which Android would rewrite before sending. Escapes of
  unreserved characters (letters, digits, `-._~`) are decoded; any other, such as
  `%20` or `%3B`, stays an escape in upper case, since a proxy may route it apart
  from the raw character. A redirect suggests its destination only when that
  differs in this spelling. An IPv6 zone id, which Android refuses,
  is not accepted either. An http address that does not parse counts as public.
  A saved address is checked again at launch; one that fails is never contacted,
  and the sign-in screen says why.
- Requests that carry the token or a secret never follow a redirect, which would
  resend them wherever it points without that warning: the client and the event
  stream fetch with `redirect: 'manual'`, and a 3xx answer is an `ApiError` of
  kind `redirected` (`redirection` in `src/api/client.ts`). It names an address to
  connect with instead only when the same API path moved to another base; a proxy
  that adds a slash, or a login page, gets no suggestion.
- Signing out drops the connection, its queries, and the event stream at once,
  then revokes the token in the background, after giving the last playback report up
  to two seconds, since revoking also ends the Jellyfin sign-in it uses. Only tokens this app minted, by
  signing in or pairing, are revoked; a pasted token may be shared with scripts
  and is only forgotten. The saved connection records which it is (`minted`).
  A keystore that refuses to delete the connection is asked again; if it still
  refuses, a notice says the sign-out may not survive the next launch. A sign-in
  cancelled while the keystore saved it is removed the same way, and the sign-in
  screen says so when the keystore keeps it.
- The browser build keeps the connection in memory only.

## Routes

Each tab's root lives only in its own group, `src/app/(tabs)/(home)/index.tsx`,
`(explore)/explore/index.tsx`, `(library)/library/index.tsx`, and so on, so `/explore`
and `/library` always select their tabs.
The detail routes live once in `src/app/(tabs)/(home,explore,library,music,activity)/`,
whose `_layout.tsx` is every tab's stack, anchored at that tab's root; a detail
route opens inside whichever tab pushed it. Link to shared screens only through
`routes` in `src/ui/routes.ts`. `src/ui/routes.test.tsx` holds the tab and stack
each cold link and push must land in.

| URL | Screen | Owner |
| --- | --- | --- |
| `/` | Home tab | Home |
| `/explore` | Explore tab | Explore |
| `/explore/[type]/[tmdbId]` | `routes.exploreTitle('movie' \| 'tv', tmdbId)` | Explore |
| `/library` | Library tab | Library |
| `/movies/[id]` | `routes.movie(id)` | Library |
| `/tv/[id]` | `routes.series(id)` | Library |
| `/tv/[id]/season/[season]` | `routes.season(seriesId, season)` | Library |
| `/tv/[id]/episode/[episodeId]` | `routes.episode(seriesId, episodeId)` | Library |
| `/manage` | `routes.manage(target, { releases })` — the Manage sheet of a film, series, season, episode, artist or album; `releases` opens it searching. A link from outside opens Home instead | Library |
| `/music` | Music tab | Library |
| `/music/albums`, `/music/artists`, `/music/favourites` | `routes.albums`, `routes.artists`, `routes.favourites`, in the Music tab only | Library |
| `/music/artists/[id]` | `routes.artist(id)` | Library |
| `/music/albums/[id]` | `routes.album(id)` | Library |
| `/activity` | Activity tab: what needs the person, what is running, the week ahead | Activity |
| `/downloads` | `routes.downloads` | Activity |
| `/downloads/policy` | `routes.downloadsPolicy` — speed cap and weekly schedule | Activity |
| `/downloads/[protocol]/[id]` | one Usenet job or torrent, `usenet` or `torrent` | Activity |
| `/calendar` | `routes.calendar` | Activity |
| `/requests` | `routes.requests` | Activity |
| `/requests/[id]` | `routes.request(id, { decline })` — `decline` opens it at the reason, which a decline owes the person | Activity |
| `/account` | `routes.account` — the account sheet, behind the initials on Home; a link from outside opens Home instead | Account |
| `/player` | full-screen player, outside the tabs | Player |
| `/now-playing` | `routes.nowPlaying` — music's sheet over the tabs; a link from outside opens Home instead | Music |
| `/now-playing/queue` | `routes.queue` — the queue, pushed inside that sheet | Music |
| `/connect` | sign-in while signed out; `constellarr://connect?server=…&code=…` from the web app's Connect a phone can only pair, with the server it names shown in full | Onboarding |

Requesting happens on Explore, title and album pages; Requests is where they are
followed and answered (backlog #25, #26). A link from outside the app
has no current tab, so `src/app/+native-intent.ts` sends a shared URL to the tab that
owns it: movies and TV to Library, albums and artists to Music, Explore to Explore,
Downloads, Calendar and Requests to Activity, and the sheets, which belong to the
page under them, to Home.
A link that already names a group (`/(activity)/movies/7`) is left alone. It first
unwraps a development launcher's link (`?url=` or `__expo_url=`), and turns a
Connect link into an internal `/connect` path whose query stays encoded, so an
address holding `&`, `=`, or `%` reaches the pairing screen as the web app sent it.

A feature adds its detail routes inside its folder in the shared group
(`downloads/…`, `explore/…`, `requests/…`, `movies/…`) and its own screens under
`src/features/<area>`; a new top-level folder there also needs an owner in
`+native-intent.ts`. Only the owner of a route edits it; the layouts and
`+native-intent.ts` are shared.

## Ownership

| Area | Features | API files |
| --- | --- | --- |
| Library, and the Music tab's pages | `src/features/library` | `movies.ts`, `tv.ts`, `music.ts`, `subtitles.ts` |
| Activity (downloads, requests, calendar) | `src/features/activity` | `downloads.ts` (Usenet and torrents), `transfer-progress.ts`, `requests.ts`, `calendar.ts` |
| Explore | `src/features/explore` | `discovery.ts` |
| Home | `src/features/home` | `home.ts` (Jellyfin rows, Constellarr-backlog#24) |
| Account | `src/features/account` | `operations.ts` (server version; its firing alerts are read by `ui/needs-you`) |
| Player | `src/player`, `src/features/player` | `playback.ts`, `jellyfin.ts` (the Jellyfin sign-in and music streams) |
| Music | `src/features/music` (mini player, Now Playing, queue) | none: it reads the queue in `src/player` |

Shared and changed only with care: `src/ui`, `src/theme`, `src/session`,
`src/api/client.ts`, `events.ts`, `query-keys.ts`, and `recommendations.ts`.
