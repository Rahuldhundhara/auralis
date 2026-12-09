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

## Follow-up fixes (same 1.0.7 build)

- Track rows are cleaner: the inline download icon and remove (×) button were
  removed. Every row now shows only duration, like (heart) and the "⋯" menu;
  Download and Remove-from-playlist live inside that menu.

- **Song starts are fast again:** the blocking second-Audio-element URL
  validation was removed from the fast path; the next-track warm no longer
  races the current tap; warms/prefetches are fast-only (no yt-dlp spawn);
  yt-dlp starts at 1.5s instead of 180ms; a single 4s fast attempt replaces
  the duplicating 2×1.8s retries; the native resolver probes with a bounded
  range and remembers the winning profile.
- Daily-nudge trending fetch is deferred ~20s after launch, parallelised and
  negative-cached, so it never competes with the first tap. Card previews
  defer while a song is loading/playing.
- **Playlists no longer disappear after playing a song:** Firestore data now
  writes through to the native store, native commits preserve cloud fields
  in the renderer, deletes use session tombstones chained through the write
  queue, batches are chunked (≤400 ops), "written" is only marked on success,
  pre-clear local data is stashed and migrated on sign-in, and `syncReady`
  waits for the first playlists snapshot (12s fallback).
- **Profile photo** crops exactly as previewed (cover-fit × zoom) instead of
  auto-zooming from natural pixels; an un-applied crop is applied on Save and
  read errors are reported.
- Section scroll arrows removed (finger scrolling only; "Show all" stays).
- Fixed: artist-page "More" menu crash (JSX icon), updater doing nothing when
  install permission was already granted, one-way lyrics provider toggles,
  silent cookie-dialog failures, recognition mic orphaned by tab switches,
  and the importing button getting stuck. About tab is reachable on Android
  (yt-dlp update).

## Carried forward from 1.0.6

- Crackling fix: lightweight aurora overlay, aurora paused while buffering, no
  redundant audio parameter writes, DSP graph only rebuilt when EQ changes.
- Gradient tagline per app launch, aurora lights while playing, compact CSS
  Auralis-logo buffering spinner, smooth page transitions.
- Daily notification is no longer a fixed line: a rotating pool of cheesy
  Hinglish lines (with the listener's favourite artist), plus trending and
  newly released songs fetched from YouTube Music charts/new releases. The
  receiver picks a different message every day without immediate repeats.
- Playlist stability, taste-driven Made for you, three-source playlist import,
  optional taste setup, Update settings section, YouTube login removed.

## Build artifacts

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Auralis-1.0.7-android.apk` | 105980984 | `5B2FF01924AE3DFB701F83ACB7DB206F3917F8A1D45513432AAABAC4E59405B3` |
| `Auralis-1.0.7-android.aab` | 105476562 | `85F145A85703856BF373503DC6245524E69D9FBE89937656CDBB8BEFF5E09DCC` |

