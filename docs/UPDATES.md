# Over-the-air updates

JavaScript and image changes can reach installed apps without a store release.
Native changes cannot. The app uses `expo-updates` with our own update server at
`https://updates.constellarr.stream/mobile`, which is separate from
Constellarr Cloud.

## What the app does

The app asks for an update each time it starts from scratch, downloads it in the
background, and uses it the next time it starts from scratch. It never reloads
while someone is using it. Coming back from the background is not a start, so an
update can take a few days to reach everyone. Without a connection the app starts
with the code it has.

An update runs only on builds with the same **fingerprint**, a hash of everything
that goes into the native build: native packages, patches, config plugins, native
settings in `app.json`, and the signing certificate. Version and build numbers,
npm scripts, and `.gitignore` are left out (`fingerprint.config.js`). Linux and
macOS give the same fingerprint for this project (checked 2026-12-26).

The **Account** sheet, behind the initials on Home, shows the installed build
under "App version" and the date and commit of the running update under
"Downloaded update", with `beta` added when it is one for testers. "None" means the
app runs the code it was installed with. `Constants.expoConfig` describes the
running update, not the installed build; read the build from `expo-application`.

## Over the air or store build

| Change | How it ships |
| --- | --- |
| Fix, wording, layout, small improvement in TypeScript or images | Over the air |
| Big feature, or anything that changes what the app is for | Store build and review, even when it is only JavaScript |
| New or updated native package, patch, config plugin, permission, icon, Expo SDK | Store build; the publish command refuses it |

Apple's developer agreement allows downloaded JavaScript that keeps the app's
purpose, but App Review guideline 2.5.2 is worded more strictly. Reviewers must be
able to see every feature that matters in a build they reviewed.

## Testers first

An update can go to testers before everyone else.

- **iPhone:** whoever installed the app from TestFlight is a tester. TestFlight and
  the App Store hand out the same build, so the app asks iOS where it came from at
  every start. Apple's reviewers count as testers too.
- **Android:** an app cannot tell a Google Play test from a normal install, so people
  choose with **Beta updates** in the account sheet. The switch is not shown on
  iPhone, because App Review guideline 2.2 keeps betas in TestFlight.

A new tester gets the first beta update after two restarts. An update for everyone
also replaces the beta. Someone who stops being a tester goes back to what everyone
has, after the next two restarts.

The app only adds `channel="beta"` to the update check (`src/session/beta-updates.ts`).
Do not use `setUpdateRequestHeadersOverride` for this: while an override is active,
`expo-updates` refuses to start the code inside the build.

## After every released build

Record the build, from the commit it was made from. Without this there is nothing
to publish to. The fingerprint comes out of the released file itself:

```sh
# iOS, from the .xcarchive
cat <archive>/Products/Applications/Constellarr.app/EXUpdates.bundle/fingerprint
# Android, from the .aab (assets/fingerprint in an .apk)
unzip -p <app.aab> base/assets/fingerprint

npm run ota -- record <ios|android> <fingerprint>
```

Then commit `ota/builds.json` to `main`, where publishing looks for it from any branch.

## Release

Publishing a release on GitHub sends it out (`.github/workflows/release.yml`):

| On GitHub | Who gets it |
| --- | --- |
| Pre-release, such as `v1.3.1-rc1` | Testers |
| Full release, or a pre-release turned into one | Everyone |
| Either, when it needs a store build on any platform | Nobody; the run fails and says why |

The tag must start with `v`. The checks have to pass first. A platform that has no
released build yet is skipped, and so is a release whose code the builds already
have, unless an update is already out for them. A store build is still made and
uploaded by hand: record it, then rerun the failed run of its release if there is one.
Let one release finish before publishing the next.

The job that installs packages and exports the update has no secret. A second job
installs nothing, signs, and uploads. The key is in the GitHub environment
`updates`, which only `v*` tags can use, and Google accepts an upload only from there.

## Publish by hand

```sh
npm run ota -- publish <ios|android> beta  # testers only
npm run ota -- publish <ios|android>       # everyone, testers included
```

Publish each platform on its own, from a commit that is pushed and has no local
changes. Try the change in a Release build first. The command installs the locked
dependencies, exports the bundle, signs it, uploads it, and checks that the server
answers with it. It refuses when

- no released build has this fingerprint: the change needs a store build;
- a released build with this fingerprint has code the commit does not contain:
  the update would take those phones back;
- the signing key does not match the certificate in the app.

When `main` has moved on natively, branch from the commit of the released build
(`ota/builds.json`), make the fix there, and publish from that branch.

## Roll back

```sh
npm run ota -- list
npm run ota -- rollback <update id>    # offer that earlier update again
npm run ota -- rollback <fingerprint>  # return those builds to the code they were installed with
```

Add `beta` to either to roll back testers only. Rolling back everyone includes them.

A rollback travels like an update: phones pick it up at the next start and use it
at the one after. It does not undo what the bad update wrote on the phone. An
update that crashes before its first screen is dropped by the app itself, which
goes back to the previous code; on Android it closes once first.

## The signing key

The app refuses an update that is not signed with the private key belonging to
`ota/certificate.crt`. The app holds sign-ins for people's own servers, so whoever
has this key can take them. It never belongs in this public repository or on Google
Cloud. Publishing reads it from `~/.config/constellarr/ota-signing-key.pem`; the
owner's private infrastructure notes hold the copy to restore it from. Uploading
needs `gcloud` signed in to an account that can write to the bucket.

GitHub holds another copy as the secret `OTA_SIGNING_KEY` of the environment `updates`.

- **Lost key:** installed builds can no longer be updated over the air. Make a new
  key and ship a store build.
- **Leaked key:** delete the Cloud Run service so that no phone is offered anything,
  then make a new key and ship a
  store build. Builds with the old certificate stay exposed to whoever controls the
  update address.
- **New key:** `npx expo-updates codesigning:generate`, replace
  `ota/certificate.crt` and the GitHub secret, and change `keyid` in `app.json`. Both change the
  fingerprint, so old builds keep to updates signed with the old key.

The certificate expires in December 2046.

## The server

Both parts run on Google Cloud:

- **The update check**, `https://updates.constellarr.stream/mobile`, is a small
  Cloud Run service. It picks the file for the platform and fingerprint in the
  request headers and answers 204 when there is none. It reads that file from the
  bucket on every check, so publishing and rolling back need no deploy and take
  effect at once.
- **The files** are in the public Cloud Storage bucket `constellarr-updates`, and
  phones download them straight from there. Anyone can fetch a file by name, nobody
  can list them. `mobile/updates/<platform>/<fingerprint>/` keeps every offered
  answer, with the live ones as `current` for everyone and `beta` for testers;
  `mobile/assets/` holds bundles and images under names that follow their content.

Files are signed before they are uploaded, so Google never holds the key, and
changing a file there only makes phones refuse it.

**Nothing about a request may be kept.** The request log of the service is
excluded, the bucket has no usage or data access logs, and the service passes
nothing about the phone on to the bucket. The app replaces two headers that
`expo-updates` would otherwise send, a random ID for the installation and the text
of the last crash, with the word `none` (`requestHeaders` in `app.json`). The
privacy policy relies on this, so check it after any change to the hosting.

The address is compiled into the app: keep the domain name when the server moves.
Never remove or change a file under `mobile/assets/`, because a phone may still be
about to download it.
