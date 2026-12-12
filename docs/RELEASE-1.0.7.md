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

- Home hero/tagline panel and playback aurora removed. A three-row
  cylindrical Made-for-you scroller (playlists, likes, recent, searched
  songs) now sits on top; rows scroll manually (finger/trackpad) with edge
  fade — no auto-marquee and no rotation. The background shows only a
  static, zoomed, transparent Auralis logo that scrolls away with the page.
  Appearance has a **Glassy mode** toggle: ON makes every bar/button/card
  glassy/translucent app-wide; OFF returns all surfaces (and the logo
  backdrop) to solid normal. Floating overlays (queue drawer, modals, menus,
  Now Playing) stay fully opaque in both modes so nothing bleeds through.
  Search warms and the daily-nudge fetch now skip while a song is
  loading/playing.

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
- Final polish: Made-for-you rows keep a frozen order for the whole session,
  so a card never moves under a finger, and every tap resolves and plays that
  exact song even when the fast stream fails (fallback search kicks in,
  ~13s worst case). Now Playing artwork requests the reliable 512px avatar
  size because 960px channel avatars return 404 and left the frame blank.
- New Android backdrop logo: one giant mark cropped to its right half and
  anchored off the top-left corner, blurred, lying behind "Made for you" and
  sliding up with the page. It never reaches Trending, and the glassy search
  pill blurs it visibly as it passes underneath.
- Glass now survives real phones: frosted fills use plain rgba instead of
  `color-mix`, which older Android WebViews reject (the fallback made the top
  bar and player opaque). The mini player is lifted over the scrolling page
  with reserved bottom padding, so cards visibly blur through it and stay
  reachable.
- Trending uses the Made-for-you card design in three stacked rows inside one
  horizontal scroller, so a single swipe moves all three rows together. It
  stays in its original lower position with no background logo behind it.
- True edge-to-edge on Android: the app draws under the status and navigation
  bars (`setDecorFitsSystemWindows(false)`, transparent bars, `100dvh`), and
  native insets are injected as safe-area CSS variables so page art, the top
  bar, the search pill and the dock reach the screen edges without clipping.
  The search bar and the whole player + bottom navigation dock overlay the
  scrolling page with real backdrop blur, so content visibly frosts as it
  passes underneath. System bar icons follow the app theme.
- Adaptive for every screen: layouts were checked at 360×568, 360×640,
  640×360 landscape and 800×1280 tablet, including left/right cutout insets;
  the dock, search field and player stay inside the visible area on each.
- The keyboard no longer fights the layout: while the IME is open the dock
  hides, the bottom inset drops to zero, and the focused field/results get the
  remaining height. The WebView also claims focus on start/resume, so the
  first touch swipe scrolls instead of being swallowed by a cold renderer.
- Final glass polish: the cropped home logo wash is slightly smaller and
  softer (11px blur, more spread), the track "⋯" menu now frosts with the same
  translucent fill/hairline/blur as the rest of Glassy mode, and turning
  Glassy mode off returns the header, search pill and player to fully solid,
  unblurred surfaces.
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
| `Auralis-1.0.7-android.apk` | 106018642 | `E5E5E25AB3EA9A51D30AB8AFF4918471C24D79009ECA54640265430CB3A64AF8` |
| `Auralis-1.0.7-android.aab` | 105514297 | `F9C9F8779040BFCA0F93B7595D595AF0896150AEFB3ED680C0E56FB97C2BB71D` |

