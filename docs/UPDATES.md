# In-app updates

Auralis updates itself from the public GitHub releases of
`Rahuldhundhara/auralis`. Nothing is opened in a browser: the new build is
downloaded inside the app, checked against its SHA-256 hash, then installed and
relaunched automatically.

## What the user sees

- On launch (after about 3 seconds) Auralis asks GitHub for the newest Windows
  release and shows an **Update available** dialog if it is newer than the
  running build.
- **Update now** downloads the installer with a live progress bar. When the
  download finishes the app restarts itself after a 6 second countdown.
- **Skip for 24 hours** closes the dialog and puts a small **Update** chip next
  to the profile in the top bar. The chip reopens the same dialog.
- Skipping never extends: one skip is exactly 24 hours. After that the dialog
  reopens and cannot be dismissed until the update is installed.
- Once the new version is running, no update is offered, so the chip
  disappears.
- If a newer version is published, the previous skip no longer applies and the
  new update is offered immediately.
- Long-running sessions check again every 4 hours.

## How a release is picked

A release is considered only when it is **not a draft and not a pre-release**
and has an asset named exactly:

```
Auralis-Setup-<major>.<minor>.<patch>.exe
```

The highest version wins. Android and Linux releases are ignored because they
do not contain that asset. `Auralis-Portable-<version>.exe` is used when the
running build is the portable target.

`SHA256SUMS.txt` is preferred for integrity checking; the GitHub asset digest
is used as a fallback.

## Publishing a new version

1. Bump the version in `package.json` and `package-lock.json`.
2. Build the installers:

   ```powershell
   npm run dist
   ```

3. In GitHub, create a new release whose tag is the same version (for example
   `v1.3.1`) and attach these files from `release/<version>/`:

   ```
   Auralis-Setup-<version>.exe
   Auralis-Portable-<version>.exe
   Auralis-Setup-<version>.exe.blockmap
   latest.yml
   SHA256SUMS.txt
   ```

4. Paste the user-facing changes into the release description. Auralis shows
   that text in the update dialog.
5. Publish it as a normal release, not as a draft or pre-release.

The version in the asset name is what matters. Uploading only the Portable
build does not make the update available to installed users, so keep both in
the release.

## Testing without a release

Development builds accept a mock feed:

```powershell
$env:AURALIS_DEV='1'
$env:AURALIS_UPDATE_API='http://127.0.0.1:9481/releases'
npx electron . --remote-debugging-port=9222
```

The feed must return the same shape as the GitHub `releases` API. Development
builds can download and verify an update, but they never replace themselves.
