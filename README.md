<p align="center">
  <a href="https://github.com/Rahuldhundhara/auralis/releases/tag/v1.0.9-android">
    <img src="docs/holiday/banner-1.0.9.png" alt="Merry Christmas and Happy New Year from Auralis — Auralis 1.0.9 for Android" width="100%" />
  </a>
</p>

<h1 align="center">Auralis for Android 1.0.9</h1>

<p align="center">
  <strong>🎄 Merry Christmas &amp; Happy New Year from Auralis!</strong><br />
  A calmer, glassier way to listen to YouTube Music — with a limited-edition holiday look, faster playback and a library that feels like yours.
</p>

<p align="center">
  <strong>Version 1.0.9</strong> · <code>versionCode 10009</code> · <code>com.auralis.music</code> · Android 7.0+ (API 24) · GPL-3.0-or-later
</p>

<p align="center">
  <a href="https://github.com/Rahuldhundhara/auralis/releases/download/v1.0.9-android/Auralis-1.0.9-android.apk"><strong>⬇ Download Auralis-1.0.9-android.apk</strong></a>
  · <a href="https://github.com/Rahuldhundhara/auralis/releases/download/v1.0.9-android/Auralis-1.0.9-android.aab">AAB</a>
  · <a href="https://github.com/Rahuldhundhara/auralis/releases/download/v1.0.9-android/Auralis-1.0.9-android.sha256">Checksums</a>
  · <a href="docs/RELEASE-1.0.9.md">Release notes</a>
</p>

> Auralis is an independent, unofficial client. It is not affiliated with, endorsed by or sponsored by YouTube or Google. You are responsible for how you use it and for following the terms of the services you access.

## 🎄 A limited-edition holiday look

To wish everyone a Merry Christmas and a very Happy New Year, Auralis 1.0.9
wears a festive outfit for the season:

- A **snowy Christmas boot splash** — winter glow, orbiting arcs, staggered
  `AURALIS` letters, a Santa-hat drop, snow puff and falling snow.
- A **Santa-hat launcher icon** plus festive icons in the top bar, Home,
  Search, auth/onboarding, Settings → About, the loading spinner and the favicon.
- The **holiday look is temporary**: it is active through **10 January 2027**
  and switches back to the classic Auralis logo, launcher icon and original
  splash automatically at **11 January 2027, 00:00:00 local time**. The original
  assets are never deleted; the launcher entry switches between two
  `activity-alias` entries at runtime, backed by a native cutoff alarm and the
  renderer's reactive holiday clock.

| Snowy boot splash | Holiday Home | About with Christmas icon |
| --- | --- | --- |
| ![Christmas boot splash](docs/holiday/screenshot-boot-splash.png) | ![Holiday Home](docs/holiday/screenshot-home.png) | ![About screen](docs/holiday/screenshot-about.png) |

| Settings + holiday spinner | Christmas launcher icon |
| --- | --- |
| ![Settings screen](docs/holiday/screenshot-settings.png) | ![Launcher icon](docs/holiday/screenshot-launcher.png) |

🎁 **Old builds:** every installed **Auralis 1.0.4–1.0.8** gets this release
through the built-in updater — the flashing update badge appears in the top bar
and **Settings → Update → Check now** works too. The APK is downloaded inside
the app, verified against its published SHA-256 and handed to the Android
installer. See [docs/APP-UPDATES.md](docs/APP-UPDATES.md).

## What's new in 1.0.9

- **Faster playback & stream recovery** — shared connection pool for the fast
  resolver, realistic chunk probes, automatic refresh of stale `visitorData`
  with a retry, launch-time visitor warm-up and Home cards that resolve and
  pre-buffer the songs you are about to tap.
- **Drag-to-reorder queue** — long-press an upcoming row and drag it to a new
  spot, with edge auto-scroll and a `Remove from queue` action.
- **Custom accent colour** — pick any hue, saturation and brightness, type a
  hex code or choose extra presets in Settings → Appearance.
- **Editable playlist covers** — upload a custom cover photo or remove it to
  fall back to automatic artwork; covers sync with your library.
- **Better Home & navigation** — keeps continuation-loaded shelves when you
  come back from a section, restores scroll positions after async content
  loads, and scopes the Home feed cache per account.
- **Onboarding & sign-in** — only brand-new accounts see the taste setup,
  existing sessions go straight in, and Firebase Auth now waits for session
  restoration before reading a profile. New accounts get a welcome animation.
- **Glassy OLED look** — includes everything from 1.0.8: frosted search,
  player, dock and track menus with real backdrop blur, true-black default,
  mint accent, Glassy mode off by default, three-row Made for you / Trending
  and edge-to-edge layout.
- **Leaner build** — retired the unused Shazam-style Identify flow and its
  native sample download.

Full details, checksums and verification: [docs/RELEASE-1.0.9.md](docs/RELEASE-1.0.9.md).

## Install

Download the signed APK from the [v1.0.9-android release](https://github.com/Rahuldhundhara/auralis/releases/tag/v1.0.9-android):

| File | SHA-256 |
| --- | --- |
| [`Auralis-1.0.9-android.apk`](https://github.com/Rahuldhundhara/auralis/releases/download/v1.0.9-android/Auralis-1.0.9-android.apk) | `e98d081b4799f262bed8b579258074a9f680667b5fcce73d11d988dab225341d` |
| [`Auralis-1.0.9-android.aab`](https://github.com/Rahuldhundhara/auralis/releases/download/v1.0.9-android/Auralis-1.0.9-android.aab) | `b5b461b31963cdb6c8ff3cd6bd3edc588252a907f2237b50690204e3ed27f31d` |

Open the APK on your phone and confirm the install. Upgrading from 1.0.4–1.0.8
keeps your playlists, likes, downloads and settings intact. The signing key and
package name are unchanged.

## Features

| | |
|---|---|
| **Home** | Personalised feed, *Made for you*, Recently Played, Trending shelves and quick picks |
| **Explore & Search** | Moods, genres and charts; search songs, videos, albums, artists, playlists and podcasts, with song picks starting a related station |
| **Library** | Likes, local playlists with custom covers, saved albums and artists, recently played, listening history and search history |
| **Now Playing** | Full-screen artwork, synced lyrics with word highlighting, swipe between tracks and an open queue |
| **Queue** | Upcoming tracks with long-press drag-to-reorder, remove from queue and auto-scroll at the edges |
| **Player** | Seek, speed, repeat, shuffle, sleep timer, prefetch, media keys and background playback |
| **Downloads** | Offline audio downloads with live progress, cancel, delete and auto-download for liked songs |
| **Account** | Email/password or Google sign-in, profile editing and synced library |
| **Look and feel** | Glassy OLED surfaces with real blur, true-black and other themes, preset accents plus a custom accent picker |
| **Holiday theme** | Temporary Christmas boot splash and branding through 10 Jan 2027, auto-restoring on 11 Jan 2027 00:00 local |
| **In-app updates** | Flashing update badge, in-app APK download, SHA-256 verification and Android installer handoff |

## Build from source

Requirements: Node.js 22+, JDK 21, Android SDK (compile SDK 35, build-tools 35)
and the Android NDK/CMake set up for the native yt-dlp integration.

```powershell
npm install
npm run typecheck:android
npm run build:android          # Vite build -> android/app/src/main/assets/www

cd android
./gradlew :app:assembleRelease -Pauralis.abis=arm64-v8a,armeabi-v7a
./gradlew :app:bundleRelease   -Pauralis.abis=arm64-v8a,armeabi-v7a
```

Signing is read from `android/keystore.properties` (not committed). Outputs:

- `android/app/build/outputs/apk/release/app-release.apk`
- `android/app/build/outputs/bundle/release/app-release.aab`

The desktop editions (Windows and Linux) live on the
[`main` branch](https://github.com/Rahuldhundhara/auralis/tree/main). For the
in-app update publishing checklist see [docs/APP-UPDATES.md](docs/APP-UPDATES.md);
for the project background see the [Windows README on `main`](https://github.com/Rahuldhundhara/auralis#readme) and the docs under [`docs/`](docs/).

## Licence

GPL-3.0-or-later. Auralis bundles open-source components; see
[docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) and [`LICENSE`](LICENSE).
