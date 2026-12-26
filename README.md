# Constellarr mobile

The Android and iOS app for [Constellarr](https://github.com/IvanPopov200/Constellarr):
your films, series, music, downloads, and requests on a phone, with a built-in
player that opens the files a self-hosted library actually holds.

Built with Expo and React Native. Playback uses libVLC; see
[docs/PLAYER.md](docs/PLAYER.md).

## Development

Install Node.js 22 or newer, then:

```sh
npm install
npm run check        # type check, lint, tests
```

The app contains native code, so it runs in a development build rather than
Expo Go. With the Android SDK or Xcode installed:

```sh
npm run android      # build and run on an emulator or a connected phone
npm run ios          # macOS only
npm start            # start the dev server for an installed development build
```

[docs/DEVICES.md](docs/DEVICES.md) covers working on Linux with the simulator and
emulator on a Mac.

`npm run web` opens the screens in a browser for quick layout work. The browser
build cannot play video and is not a product.

## Connecting

The app asks for the server address and a device token. Create the token in the
web app's settings, and use an address the phone can reach: a LAN address or a
VPN hostname, not `localhost`.

[AGENTS.md](AGENTS.md) describes the architecture and conventions.

## License

The source code is subject to the terms of the [Mozilla Public License, version 2.0](LICENSE).
The patches in `patches/` change third-party packages and keep the license of the
package they change.

Issues and pull requests are welcome. By contributing, you agree to release your
changes under the same license.
