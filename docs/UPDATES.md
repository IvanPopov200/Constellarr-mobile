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

**More → Connection** shows the installed build under "App version" and the date
and commit of the running update under "Downloaded update". "None" means the app
runs the code it was installed with. `Constants.expoConfig` describes the running
update, not the installed build; read the build from `expo-application`.

## Over the air or store build

| Change | How it ships |
| --- | --- |
| Fix, wording, layout, small improvement in TypeScript or images | Over the air |
| Big feature, or anything that changes what the app is for | Store build and review, even when it is only JavaScript |
| New or updated native package, patch, config plugin, permission, icon, Expo SDK | Store build; the publish command refuses it |

Apple's developer agreement allows downloaded JavaScript that keeps the app's
purpose, but App Review guideline 2.5.2 is worded more strictly. Reviewers must be
able to see every feature that matters in a build they reviewed.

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

Then commit `ota/builds.json`.

## Publish

```sh
npm run ota -- publish <ios|android>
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

A rollback travels like an update: phones pick it up at the next start and use it
at the one after. It does not undo what the bad update wrote on the phone. An
update that crashes before its first screen is dropped by the app itself, which
then starts with the previous code.

## The signing key

The app refuses an update that is not signed with the private key belonging to
`ota/certificate.crt`. The app holds sign-ins for people's own servers, so whoever
has this key can take them. It never belongs in this public repository or on the
update server. Publishing reads it from `~/.config/constellarr/ota-signing-key.pem`;
the owner's private infrastructure notes hold the copy to restore it from, and the
upload access that the SSH host `constellarr-updates` stands for.

- **Lost key:** installed builds can no longer be updated over the air. Make a new
  key and ship a store build.
- **Leaked key:** take the update server offline, then make a new key and ship a
  store build. Builds with the old certificate stay exposed to whoever controls the
  update address.
- **New key:** `npx expo-updates codesigning:generate`, replace
  `ota/certificate.crt`, and change `keyid` in `app.json`. Both change the
  fingerprint, so old builds keep to updates signed with the old key.

The certificate expires in December 2046.

## The server

A static file server: Caddy picks the file from the platform and fingerprint in the
request headers and answers 204 when there is none. Files are signed before they
are uploaded, so the server never needs the key, and changing a file there only
makes phones refuse it.

It keeps no access or error log, and neither may anything in front of it. The app
replaces two headers that `expo-updates` would otherwise send, a random ID for the
installation and the text of the last crash, with the word `none`
(`requestHeaders` in `app.json`).

The address is compiled into the app. Keep the domain name when the server moves.
Asset files are never changed or removed, because a phone may still be about to
download them.
