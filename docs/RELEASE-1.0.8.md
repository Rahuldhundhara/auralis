# Auralis 1.0.8 (Android) — release notes

**Status:** republished as `v1.0.8-android` with an artist-navigation fix.
`versionCode` remains **10008**, so every installed 1.0.4–1.0.7 user is offered
this build by the in-app updater.

- `versionName`: `1.0.8`
- `versionCode`: `10008`
- Package/signing key unchanged
- Release ABIs: `arm64-v8a`, `armeabi-v7a`

## Introducing the new Glassy look

- Glassy mode now frosts the search bar, player, bottom dock and track “⋯”
  menus with translucent fills, hairline borders and real backdrop blur.
- The floating queue, dialogs and Now Playing stay fully opaque, so artwork
  and text never bleed through the important surfaces.
- Turning Glassy mode **off** returns every bar, button and card to a fully
  solid, unblurred surface — including the search pill and player that
  previously kept a little frost.

## New 1.0.8 defaults

- **Black** (true-black OLED) theme, **Mint** accent and **Glassy mode off**
  are the new baseline.
- The first launch of 1.0.8 applies that baseline once for people upgrading
  from older builds. Every choice made afterwards is respected.
- A one-time **“Introducing the new Glassy look”** card appears on that first
  launch. **Try now** opens Settings → Appearance and pulses the Glassy
  switch; **Try later** dismisses the card for good. It never appears again.

## The 1.0.8 polish pass

- The giant cropped Auralis logo behind Made for you is slightly smaller,
  softer (11px blur) and still scrolls away with the feed.
- Edge-to-edge Android layout under the status and navigation bars, with
  exact safe-area insets, left/right cutout support and an IME-aware layout
  that hides the dock while typing.
- Made for you uses three synchronized, manually scrollable rows; Trending
  gets three synced rows lower down.
- Auth, onboarding and settings screens fit small phones, short screens and
  landscape without pushing controls under the system bars.
- Faster song starts, fixed disappearing playlists, profile-photo crop,
  cleaner track rows and reliable tap-to-play.
- Track actions live in the “⋯” menu; Download and Remove-from-playlist are
  inside it instead of cluttering every row.
- Fixed: artist-page “More” menu crash, updater doing nothing when install
  permission was already granted, one-way lyrics provider toggles, silent
  cookie-dialog failures, orphaned recognition mic and the stuck importing
  button.
- Fixed: opening **Artists** and starting an **Artist Station** now works for
  artists saved from YouTube Music, whose library IDs use the `MPLAUC…` form.
- Daily notifications now rotate through Hinglish lines plus trending and
  newly released songs, fetched after playback has settled.

## In-app update

The app reads `update.json` from the
`release/1.0.4-android` branch. This release publishes `versionCode 10008`
there, so installed 1.0.7 and older builds see the update badge, download the
signed APK inside Auralis, verify its SHA-256, and hand it to the Android
installer.

## Build artifacts

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Auralis-1.0.8-android.apk` | 106020862 | `08FF1BF8F3A64EB0CE965F239DC4409DD0D90A222C21908B74AE780D0AF4B3F5` |
| `Auralis-1.0.8-android.aab` | 105516524 | `742C3EA37F3C032DDB12FBE280A691CEDEEE975B84F408769796B2E01593B51C` |
