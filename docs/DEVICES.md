# Running on devices

The app runs in a development build: a native shell that loads the JavaScript
from a dev server (Metro). The shell is rebuilt only when a native dependency or
`app.json` changes; everything else is a reload.

The development client's network inspector is off (`networkInspector: false` for both platforms under `expo-build-properties` in `app.json`), because it would forward every request, passwords and tokens included, to Metro.

With the Android SDK or Xcode on the machine you work on, `npm run android` and
`npm run ios` do all of it. The rest of this page is for the other case: working
on a Linux machine with the devices on a Mac reached over SSH.

## Split setup

| | Where |
| --- | --- |
| Source, Metro, checks, Android build | the machine you work on |
| iOS build, iOS Simulator, Android emulator | the Mac |

`$MAC` below is the Mac's SSH target. It is not recorded in this repository. The
Mac needs Xcode, Node, CocoaPods, and an Android SDK with `platform-tools`,
`emulator`, one arm64 system image, and a virtual device. Commands on the Mac run
in a login shell so that `node`, `pod`, and `adb` are on the path:
`ssh $MAC 'zsh -lc "…"'`.

### One tunnel

```sh
adb kill-server
ssh -f -N -o ExitOnForwardFailure=yes \
  -L 5037:127.0.0.1:5037 -R 8081:127.0.0.1:8081 $MAC
```

- `-L 5037` makes the local `adb` talk to the Mac's adb server, so `adb devices`
  here lists the emulator there under its own serial. A local adb server would
  hold the port, hence `kill-server`.
- `-R 8081` makes the Mac's port 8081 reach Metro here. The iOS Simulator shares
  the Mac's network and finds it at `localhost:8081`; the emulator needs
  `adb reverse tcp:8081 tcp:8081` once per boot.

Then `npm start` here serves both platforms.

### Android

```sh
# Start the emulator on the Mac. Drop -no-window to see it on the Mac's screen.
ssh $MAC 'zsh -lc "adb start-server; nohup ~/Library/Android/sdk/emulator/emulator \
  -avd <name> -no-window -no-audio -no-boot-anim >/dev/null 2>&1 &"'

# Build here, install there.
npx expo prebuild --platform android
(cd android && ./gradlew app:assembleDebug)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081
```

The first build takes several minutes; later ones are incremental. Stop the
emulator from the Mac, where its console port is: `ssh $MAC 'zsh -lc "adb emu kill"'`.

### iOS

```sh
rsync -az --delete --exclude node_modules --exclude android --exclude ios \
  --exclude .expo --exclude dist --exclude .git ./ $MAC:<folder>/

ssh $MAC 'zsh -l -s' <<'EOF'
cd <folder> && npm ci && npx expo prebuild --platform ios --no-install
cd ios && pod install
xcodebuild -workspace Constellarr.xcworkspace -scheme Constellarr \
  -configuration Debug -sdk iphonesimulator -destination 'id=<simulator id>' \
  -derivedDataPath ../build/ios ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
xcrun simctl install <simulator id> \
  ../build/ios/Build/Products/Debug-iphonesimulator/Constellarr.app
EOF
```

`npm ci`, `prebuild`, and `pod install` are needed again only when dependencies
or `app.json` change. If `pod install` cannot find a pod version, run it once
with `--repo-update`. `build/` can be deleted after the install; keeping it
makes the next build incremental at the cost of a few gigabytes.

### Opening the app

The Android package name is `com.constellarr.mobile` and the iOS bundle
identifier is `app.constellarr.mobile`. A development
build opens on its launcher and connects to Metro on port 8081; this link skips
the launcher:

```
exp+constellarr://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081
```

The first launch shows the developer menu once; close it.

## What simulators do not prove

The emulator and the simulator decode video in software and have no real audio
path, so they prove layout, navigation, and that playback starts. Codec support,
passthrough, seek speed, Picture in Picture, and battery are judged on a phone:
see the acceptance list in [PLAYER.md](PLAYER.md).
