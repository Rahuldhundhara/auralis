# In-app updates

Auralis checks for a newer build on launch and every 6 hours. When a newer
`versionCode` is published, a flashing download badge appears in the top bar.

- **First notice:** a dialog opens immediately with **Later** and **Update now**.
  Choosing Later closes the dialog; the badge keeps flashing.
- **After 24 hours:** if the update is still not installed, the dialog reopens
  on app start with **only Update now** — no Close, no Later, and no backdrop
  or Escape dismissal. The flashing badge stays.
- Tapping the badge at any time reopens the dialog (Later is available only
  during the first day).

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

Then build the signed APK/AAB, create a new release tag (for example
`v1.0.5-android`) with those assets, and commit/push the code and tag. The app
will detect the new `versionCode` on its next check and offer the update.
