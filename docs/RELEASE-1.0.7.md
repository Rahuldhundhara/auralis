# Auralis 1.0.7 (Android) — release notes

**Status:** published as `v1.0.7-android`. `versionCode` is **10007**, so every
installed 1.0.4/1.0.5/1.0.6 user is offered this build by the in-app updater.

- `versionName`: `1.0.7`
- `versionCode`: `10007`
- Package/signing key unchanged
- Release ABIs: `arm64-v8a`, `armeabi-v7a`

## Fixed: in-app update installer

- Added the missing `android.permission.REQUEST_INSTALL_PACKAGES` manifest
  permission. Without it `canRequestPackageInstalls()` threw a
  `SecurityException`, so the installer screen never opened after the APK was
  downloaded.
- The updater now checks install permission before launching the installer.
  If it is missing, it opens the system "Install unknown apps" settings screen,
  keeps the update prompt alive and remembers the downloaded APK path.
- After the user grants permission and returns to Auralis, the install resumes
  automatically (on app resume / visibility change) — no need to tap Update
  again.
- The installer tries `ACTION_VIEW` first and falls back to
  `ACTION_INSTALL_PACKAGE` for OEM skins that need the dedicated action.
- Missing APK files and install failures now show a clear toast instead of
  failing silently.

## Carried forward from 1.0.6

- Crackling fix: lightweight aurora overlay, aurora paused while buffering, no
  redundant audio parameter writes, DSP graph only rebuilt when EQ changes.
- Gradient tagline per app launch, aurora lights while playing, compact CSS
  Auralis-logo buffering spinner, smooth page transitions.
- Daily local music nudge notification.
- Playlist stability, taste-driven Made for you, three-source playlist import,
  optional taste setup, Update settings section, YouTube login removed.

## Build artifacts

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Auralis-1.0.7-android.apk` | 105979052 | `7DA5223EA3BE7A64BEEE395F53536E51257FF61D6434A35FEF8293E56677CB48` |
| `Auralis-1.0.7-android.aab` | 105474615 | `19A8F0FBEA1FA940FEC35FBEEEE152AE74323AD6B85BEAC9BDF2813CB5BE5AE8` |

