# Auralis 1.0.9 for Android — 🎄 Merry Christmas & Happy New Year

<p align="center">
  <img src="https://raw.githubusercontent.com/Rahuldhundhara/auralis/v1.0.9-android/docs/holiday/banner-1.0.9.png" alt="Merry Christmas and Happy New Year from Auralis — Auralis 1.0.9 for Android" width="100%" />
</p>

**Wishing everyone a Merry Christmas and a very Happy New Year from Auralis!** 🎁
This release unwraps a limited-edition holiday look for Android — a snowy boot
splash, a Santa-hat launcher icon and festive branding across the app — together
with faster playback, a drag-to-reorder queue, custom accent colours and
editable playlist covers. The holiday look is temporary and restores the
classic Auralis look automatically on **11 January 2027 at 00:00 local time**.

**Published as:** `v1.0.9-android`

- `versionName`: `1.0.9`
- `versionCode`: `10009`
- Package `com.auralis.music`, same signing key — installs over 1.0.4–1.0.8
- Release ABIs: `arm64-v8a`, `armeabi-v7a`

**In-app update:** `update.json` on the `release/1.0.4-android` channel now
advertises `versionCode 10009`, so every installed **1.0.4–1.0.8** build sees the
flashing update badge and the update dialog, downloads this signed APK inside
Auralis, verifies its SHA-256 and hands it to the Android installer. The dialog
becomes mandatory after 24 hours, as before.

## 🎄 The limited-edition holiday look

- **Launcher icon** — `MainActivityChristmas` (`@mipmap/ic_launcher_christmas`)
  is enabled by default; the original `MainActivityOriginal`
  (`@mipmap/ic_launcher`) stays in the APK, disabled. Both are launcher aliases
  of the same `MainActivity`, switched at runtime with
  `PackageManager.setComponentEnabledSetting(..., DONT_KILL_APP)`.
- **Snowy boot splash** — the original Auralis splash is untouched. During the
  holiday window, `index.html` plays the Christmas animation before paint:
  winter glow, orbiting arcs, play mark, staggered `A U R A L I S` letters,
  scan line, a **Santa hat drop**, snow puff and an 80-flake snow canvas. The
  holiday splash also stays up for a minimum of 4.3 s so the scene can finish;
  the original splash timing (~2.55 s) is unchanged. `prefers-reduced-motion`
  is respected.
- **Festive in-app branding** — Christmas icons replace the brand mark in the
  title bar, top bar, Home background logo, auth/onboarding/welcome screens,
  Search landing, Settings → About, the loading spinner and the favicon for the
  duration of the holiday window.
- **Automatic revert on 11 Jan 2027, 00:00:00 local** — 10 January is the last
  Christmas day. `HolidayTheme.java` computes the cutoff with the device's
  `Calendar` and arms an exact `AlarmManager.setAndAllowWhileIdle(RTC_WAKEUP)`
  alarm at the cutoff (+1 s grace). `HolidayThemeReceiver` flips the launcher
  aliases even if the app was never reopened; `MainActivity` and
  `NotificationBootReceiver` (boot, package replaced, time/timezone change)
  keep the aliases and alarm in sync. The renderer's `src/lib/holiday.ts`
  applies the same cutoff reactively so logos and the boot class switch at
  midnight without a restart.
- **Foreground-safe switch** — disabling the alias that hosts the visible task
  makes Android close that task. At the cutoff the new alias is enabled
  immediately and the old alias is disabled only once the app leaves the
  foreground (`onStop`), so an open app stays open while everything inside it
  flips back to the original look.
- **Nothing original was deleted** — original launcher resources, splash assets,
  `public/icon*.png`, CSS and DOM stay intact alongside the added `holiday/`
  assets in `public/` and `android/app/src/main/assets/www/`.

### Holiday look in action

| Snowy boot splash | Holiday Home | About with Christmas icon | Settings + spinner |
| --- | --- | --- | --- |
| ![Christmas boot splash](https://raw.githubusercontent.com/Rahuldhundhara/auralis/v1.0.9-android/docs/holiday/screenshot-boot-splash.png) | ![Holiday Home](https://raw.githubusercontent.com/Rahuldhundhara/auralis/v1.0.9-android/docs/holiday/screenshot-home.png) | ![About screen](https://raw.githubusercontent.com/Rahuldhundhara/auralis/v1.0.9-android/docs/holiday/screenshot-about.png) | ![Settings screen](https://raw.githubusercontent.com/Rahuldhundhara/auralis/v1.0.9-android/docs/holiday/screenshot-settings.png) |

| Launcher icon in the app drawer |
| --- |
| ![Christmas launcher icon](https://raw.githubusercontent.com/Rahuldhundhara/auralis/v1.0.9-android/docs/holiday/screenshot-launcher.png) |

## What's new in 1.0.9

### Faster playback and stream recovery

- The fast native resolver now shares its OkHttp connection pool with the API
  client, so the player reuses the warm TLS connection to `googlevideo`.
- Candidate URLs are probed with the same bounded chunk the media proxy
  requests, matching real playback behaviour.
- When a stale `visitorData` makes a probe reject a `VISIONOS` URL (the old
  visitor id gets an `OK` player response but 403s past the first megabyte),
  Auralis fetches a fresh visitor id from the watch page and retries once. The
  fresh id is written back to the renderer so later songs skip the refresh.
- The visitor id is warmed at launch; the fast-resolve window was widened to
  6 s and the yt-dlp fallback delay to 5 s, so transient slow responses no
  longer drop straight to the slower fallback.
- Home warms the visible songs right after paint: the first six get resolved
  URLs, and the top three are primed with a real audio element plus a 512 KB
  WebView cache prefix. Starting a new song stops other pre-buffered cards so
  nothing competes with the track you tapped.

### Queue, covers and personalisation

- **Drag-to-reorder queue** — long-press any upcoming row and drag it to a new
  position, with a floating row following your finger, auto-scroll near the
  edges and a `Remove from queue` action in the row menu.
- **Custom accent colour** — pick any hue, saturation and brightness with live
  sliders, type a hex code or choose from extra presets in Settings →
  Appearance.
- **Editable playlist covers** — upload a custom cover photo for any local
  playlist, or remove it to fall back to the automatic artwork. Custom covers
  sync with your library; imported playlists pick up artwork from their tracks.
- **Home feed + scroll memory** — Home keeps its continuation-loaded shelves
  when you open a section and come back, saved scroll positions wait for
  skeleton content to finish growing, and the feed cache is scoped per account.
- **New-account welcome** — brand-new accounts get a welcome animation with a
  glow blast before entering the app.

### Onboarding, sign-in and cleanup

- Only genuinely new accounts see the language/artist taste setup; existing
  accounts and restored sessions go straight into the app.
- Firebase Auth now finishes restoring its persisted session before the profile
  is read, and redirect-based sign-in resumes cleanly on the next launch.
- Removed the unused Shazam-style **Identify** flow (and its native sample
  download and docs) from Android to keep the app lean.
- Includes everything from **1.0.8** for older builds: the Glassy OLED redesign
  (frosted search, player, dock and menus with real blur), Black/Mint/Glassy
  off defaults, three-row Made for you and Trending, edge-to-edge layout and
  the IST notification schedule.

## Checksums and build verification

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Auralis-1.0.9-android.apk` | 107143933 | `e98d081b4799f262bed8b579258074a9f680667b5fcce73d11d988dab225341d` |
| `Auralis-1.0.9-android.aab` | 106639096 | `b5b461b31963cdb6c8ff3cd6bd3edc588252a907f2237b50690204e3ed27f31d` |

- `package`: `com.auralis.music`, `versionCode`: `10009`, `versionName`: `1.0.9`
- `minSdkVersion`: 24, `targetSdkVersion`: 34
- APK Signature Scheme v2 verified; signer certificate SHA-256
  `5ce12bd4bc70bca6e7f1bf455b597ddebd1da7499c079dde354b02765264b875`
- `zipalign -c -P 16 4` passes
- APK contains `assets/www/holiday/*`, the built web bundle, both aliases,
  Christmas mipmaps/drawable and the holiday receivers

## In-app update channel

- `update.json` is served from
  `https://raw.githubusercontent.com/Rahuldhundhara/auralis/release/1.0.4-android/update.json`
- `apkUrl` points at this release's `Auralis-1.0.9-android.apk` and `sha256`
  matches the published APK; the app verifies the hash inside app-private
  storage before invoking the installer.
- See [docs/APP-UPDATES.md](APP-UPDATES.md) for the update flow and how future
  versions are published.
