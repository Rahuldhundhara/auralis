# In-app updates

Auralis checks for a newer build on launch and every 6 hours. When a newer
`versionCode` is published, a flashing download badge appears in the top bar.
Tapping it opens a dialog with the release notes and a **Download & install**
button.

How it works:

1. The app fetches `update.json` from the release branch:
   `https://raw.githubusercontent.com/Rahuldhundhara/auralis/release/1.0.4-android/update.json`
2. It compares the published `versionCode` with the installed
   `BuildConfig.VERSION_CODE`.
3. The APK is streamed by the native layer into app-private storage and its
   SHA-256 is verified against the published value.
4. The Android installer is opened with a `FileProvider` URI. On stock Android
   the user must confirm the install (and allow "install unknown apps" once).
   Silent installation is only possible on rooted/device-owner builds.

## Publishing a future update

For the badge to appear, **both** of these must change:

- bump `versionCode` (and `versionName`) in `android/app/build.gradle.kts`
- update `update.json` in the repository with the new values and the new APK
  SHA-256, then push it to the release branch

Then build the signed APK/AAB, upload them to the existing GitHub release tag,
and commit/push the code. The app will detect the new version on its next
check.
