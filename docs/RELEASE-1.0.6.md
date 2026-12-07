# Auralis 1.0.6 (Android) — release notes

**Status:** published as `v1.0.6-android`. `versionCode` is **10006**, so every
installed 1.0.4/1.0.5 user is offered this build by the in-app updater.

- `versionName`: `1.0.6`
- `versionCode`: `10006`
- Package: `com.auralis.music` (unchanged)
- Signing certificate unchanged
- Release ABIs: `arm64-v8a`, `armeabi-v7a`

## What's new since 1.0.5

### Crackling fixed again
- The aurora playback overlay no longer applies a full-screen `filter` or
  `mix-blend-mode`; the hue shift now runs on three small orbs only.
- Aurora animations pause while the player is buffering, and the buffering
  overlay no longer uses `backdrop-filter`.
- Settings changes no longer touch `.volume`, `.muted` or `.playbackRate` on a
  playing audio element unless those values actually changed. The Web Audio
  DSP graph is rebuilt only when EQ/normalisation settings change.
- Existing protections remain: one DOM audio element, no per-frame volume
  automation, direct output by default, wake lock during playback, and pausing
  on audio-output changes.

### UI and motion
- Home replaces the plain greeting with a large gradient italic tagline; a
  different line is selected on each app launch (not while the app is open),
  with the aurora hue matched to that line.
- Soft aurora curtains drift behind the app while a song plays.
- Buffering uses the supplied compact CSS Auralis-logo spinner in the player
  controls and over the artwork.
- Smooth fade/slide transitions between pages; reduced-motion is respected.

### Features from the 1.0.5 pass
- Created/imported playlists no longer disappear on interaction; writes are
  serialized and stale Firestore snapshots cannot overwrite fresh local data.
- **Made for you** uses taste, recent songs and the user's playlists.
- Playlist import supports Spotify, YouTube Music and JioSaavn.
- Taste selection is no longer a forced gate; Appearance opens directly.
- Settings has an **Update** section with current version, force check and a
  GitHub link; YouTube Music login was removed from Account.
- A daily local notification nudges the listener with their favourite artist.

## Build artifacts

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Auralis-1.0.6-android.apk` | 105977752 | `A17E397B9A8F0B2CC11A7F201DB22A4A8AB0A735BE119284E65AE5E2ECA584B0` |
| `Auralis-1.0.6-android.aab` | 105473309 | `99D8D2C7FB77A4F6FCD0CED06B79ECE217B3828CCC38193DB233BD53A05E44C2` |

Full 1.0.5 history: [docs/RELEASE-1.0.5.md](RELEASE-1.0.5.md).
