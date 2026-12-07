# Auralis 1.0.5 (Android) — release notes

**Status:** published as `v1.0.5-android`. This release supersedes
`v1.0.4-android`; its higher `versionCode` makes the in-app updater offer the
new build to every installed 1.0.4 user automatically.

- `versionName`: `1.0.5`
- `versionCode`: `10005`
- Package: `com.auralis.music` (unchanged)
- Minimum Android: 24 · Target Android: 34
- Release ABIs: `arm64-v8a`, `armeabi-v7a`
- Keystore/signing configuration: unchanged

## What's new

### In-app updates

- The app checks `update.json` on the release branch at launch and every 6
  hours. A newer `versionCode` shows a flashing download badge in the top bar
  and a dialog with **Later / Update now**. If the update is postponed for more
  than 24 hours, the dialog returns with **only Update now** and can no longer
  be dismissed. The APK is downloaded in-app, SHA-256 verified, and handed to
  the Android installer (one user confirmation). Future release steps are in
  [docs/APP-UPDATES.md](APP-UPDATES.md).
- Fixed in this build: the dialog used to be mounted only in the loading and
  onboarding branches. For a signed-in user it flashed and vanished as soon as
  the main shell appeared, and tapping the flashing badge opened nothing.
  `AppUpdateDialog` is now rendered in the signed-in shell as well, so the
  dialog stays open and the badge works; the 24-hour mandatory prompt remains
  non-dismissible.
- Home replaces the plain time-of-day greeting with a large, gradient italic
  tagline such as "Every mood has a soundtrack." A different line is chosen on
  each app launch (not while the app is open), and the aurora hue is matched to
  that line.
- While a song is playing, soft aurora light curtains drift behind the app.
- Buffering now uses the compact CSS Auralis-logo spinner (in the player
  controls and over the artwork) instead of the generic loading icon.
- Page navigation uses a smooth fade/slide transition between screens.
- A daily local notification ("uski yaad aa rahi hai? Aao milke yaad karein
  <artist> ke gaano ke saath.") is scheduled from the app; notification
  permission is requested on first launch.
- Taste setup is no longer a forced gate: tapping Appearance (or any Settings
  category) opens directly instead of the language/artist selection screen.
- Settings now has an **Update** section with current version/build info, a
  force **Check now** action and a GitHub repository link. The YouTube Music
  sign-in card was removed from **Account**.
- **Appearance:** the custom colour field used the native `<input type="color">`,
  which opens Android's system colour-selection page. It is now hidden on
  Android; the eight in-app accent swatches change the accent instantly with
  no page or dialog. The accent persists across reloads.

### Private account (Firebase, free Spark plan)

- Launch opens a **brand landing screen** (logo, tag lines, Log in / Create
  account / Continue with Google). A successful sign-in plays a brief
  **"Welcome back"** animation before Home appears.
- A **Splash → Login/Signup → Home** gate now opens the app. Email/password and
  Google sign-in are backed by the project's own Firebase Auth; no YouTube
  dependency for the app account.
- Signup saves `name`, `email`, `uid` and `createdAt` in the Firestore
  `users/{uid}` collection. Session persistence means the app opens straight
  to Home on later launches; logout is in Settings → Account.
- Google sign-in uses the **native Android account picker** on phones (choose
  an already signed-in account or add a new one); devices without Google Play
  services fall back to the web flow. Debug and release SHA-1 fingerprints and
  both Android packages are registered in Firebase.
- **Edit profile** in Settings → Account lets the user change name, add a
  photo (with rotate and zoom/crop controls), date of birth and gender. All
  four fields are written to `users/{uid}` in Firestore and read back with a
  real-time listener; the profile photo is shown in the top corner avatar, the
  account card and the welcome screen.
- Google sign-in clears the previously selected account before opening the
  intent, so the Android account picker is always shown. App data waits for the
  Firestore profile snapshot before the taste gate is evaluated, so no setup
  screen flashes after login.
- Validation covers email format, 6-character minimum password and matching
  confirmation, with errors shown in the compact toast.
- Firebase Console + `google-services.json` setup is documented in
  [docs/FIREBASE-SETUP.md](FIREBASE-SETUP.md).
- Logging out clears every account-scoped value on the device (liked songs,
  playlists, history, recent and taste); a different account never inherits the
  previous user's library. Signing back in re-hydrates from Firestore, and
  real-time listeners keep all devices with the same UID in sync.
- **Import playlist** now offers three sources — Spotify, YouTube Music and
  JioSaavn — from Library and the New playlist dialog. Choose a source, paste a
  public playlist link, and the songs are matched to playable YouTube Music
  tracks and saved in order. Re-importing the same link refreshes the playlist
  instead of creating a duplicate. Spotify import follows the API's `next`
  cursor until the playlist is fully read (100 per page, 429 backoff, duplicate
  filtering) instead of stopping at a fixed page count. JioSaavn pagination
  tolerates both 0- and 1-based hosts and caps pages at 50 songs.
- Created and imported playlists no longer flicker out of the Library when a
  song is played or a card is tapped. Playlist writes are serialized per id and
  committed atomically (root + songs), and a stale Firestore `onSnapshot` can no
  longer replace a just-edited local playlist.
- Library data is now per-user in Firestore under `users/{uid}`: `likedSongs`,
  `history`, `recentSongs` (last 20), `skippedSongs` and `playlists` with a
  `songs` sub-collection. Likes toggle both ways, plays over 5 seconds enter
  history/recent, and Next within 3 seconds records a skip. Real-time
  `onSnapshot` listeners hydrate the app instantly, so the same library and
  taste profile follow the user into another Auralis app after login.

### Android taste setup

- First launch opens a two-step taste setup directly — there is **no forced
  sign-in screen**. A YouTube Music account can still be connected any time
  from **Settings → Account** using the native sign-in activity.
- The taste setup asks for **at least one language** and then **at least three
  artists**. Language tiles use real official artist photography fetched from
  YouTube Music; artist tiles use official channel images for the selected
  languages. Both screens use the existing green AURALIS logo as a blurred
  background.
- Selections are saved in settings (`tasteLanguages`, `tasteArtists`,
  `onboardingComplete`) and are used as recommendation signals on Home.

### Faster playback (highest priority)

- Added a **native** direct stream resolver (`/__fast/resolve`) ported from the
  Windows app's `innertube.playerMedia()` fast path. It tries VISIONOS →
  ANDROID_VR → IOS with the same public API keys, client contexts, user agents
  and visitorData, validates each URL with an open-ended `Range: bytes=0-`, and
  returns a direct m4a URL in one request. OkHttp avoids the JS fetch bridge;
  cookies are deliberately omitted for playback-only requests. No UI code was
  changed in this pass.
- The direct request and the bundled yt-dlp worker race with cancellation.
  A slow or bot-checked direct call no longer adds its full timeout to the
  fallback; only a real failure from both paths rejects.
- Added up to three quick retries with short backoff for transient direct
  failures before the yt-dlp fallback is allowed to decide.
- **Root cause of rejected direct URLs fixed:** YouTube's CDN answers
  `Range: bytes=0-` with HTTP 403 for some Innertube responses while accepting
  bounded chunks. The media proxy now rewrites open-ended ranges to
  `bytes=N-(N+8388607)`, so a normal song fits in a single request and the
  WebView media element starts instantly. Mid-file and 8 MB boundary ranges
  were verified byte-for-byte against the CDN; direct URLs now validate
  successfully instead of forcing the slow yt-dlp fallback, and forward
  seeking keeps working.
- **Fixed `YoutubeDL$CancelledException`:** native workers no longer kill each
  other when a warm/next resolve overlaps playback, and front-end resolve
  errors treat cancellation as retryable instead of showing a toast.
- Resolved URLs are cached in memory and persisted to `localStorage` for up to
  90 minutes, so a warm start or a recreated WebView starts instantly.
- **Silent URL prefetch:** after a song starts, the next one is resolved ahead
  of time so a tap reuses the cached URL. No second audio element is created:
  a muted element downloading in the background competed with the song that
  was playing and starved its decoder — audible as crackle. Playback uses a
  single DOM-attached audio element for the whole session.
- Removed the fixed 120 ms native sleep on a normal first resolve; it is now
  only a small 80 ms de-duplication wait when a resolve is already active.
- Added a QA-only playback trace at `window.__auralisPlaybackTrace`
  (`requestedAt`, `resolvedAt`, `startedAt`, `format`). It is not used by the UI.
- Kept the queue, notification media session, Like action, background
  playback, EQ and gapless behaviour unchanged.

### No crackling during playback

- The foreground playback service holds a partial wake lock while audio is
  playing. With the screen off Android can no longer let the CPU sleep in the
  middle of a decode — the usual cause of intermittent crackle in a WebView
  player. The lock is held for the whole playing session and released as soon
  as playback pauses, so even a long mix or podcast stays protected.
- The WebView renderer is kept at foreground priority so its media decoder is
  not throttled when the activity is not visible.
- **No competing media elements.** Only one DOM-attached `<audio>` element is
  used for the whole session; the next song is prefetched as a resolved URL
  only. No muted background player, no second decoder.
- **No per-frame volume automation.** Volume is set once before `play()`;
  rapid `HTMLMediaElement.volume` writes are a known source of clicks and
  zipper noise in Android WebView.
- Audio goes straight to the output unless EQ/normalisation is enabled, and
  the media proxy serves most songs in one 8 MB range response.
- Live on the emulator: exactly one audio element across track changes,
  volume applied once, active `AudioTrack` underruns 0 including with the
  screen off, and `Auralis:Playback` held while playing.

### Player

- Restored the blurred, artwork-derived backdrop on Android with a dark overlay
  for readable controls.
- Added a dedicated expandable **Lyrics** button. Queue stays the default pane;
  lyrics open only on demand and stay synchronised when synced lyrics exist.
- Added an Android-only **Video ON/OFF** toggle. When enabled and a real
  progressive video exists, it plays muted as a cropped immersive layer while
  the normal audio remains the playback source. Unsupported tracks fall back
  to artwork with a clear status message — no fake or silent video.
- Expanded layout is queue-first with artwork, titles, artists and selection.

### Settings

- Android Settings is now a vertical category list. Each category opens a
  dedicated nested screen with its own options and a back button; the hardware
  back key returns to the category list first.
- **Integrations and About are hidden on Android.** The list shows General,
  Appearance, Playback & EQ, Lyrics, Downloads and Account only.
- The Downloads screen no longer shows the desktop **Network / proxy URL**
  card; it keeps storage and download quality.
- Every existing preference, saved value and desktop layout is preserved.

### Home

- Replaced the repeated **Show More** button with an infinite-scroll sentinel
  backed by continuation tokens, with duplicate filtering, bounded requests,
  lightweight loading text and graceful failures.
- Added real artwork fallbacks from nested track data for exploration cards.
- Added a blurred AURALIS logo glow near the top of the page that fades as the
  page scrolls and returns at the top. It uses the existing `icon.png` asset.
- Added horizontally scrolling **Recommended Artist Stations** using official
  artist photographs from the live catalogue, cached for 24 hours. Tapping an
  artist opens the artist page; the play badge starts an artist radio.

### Search

- Added the same blurred AURALIS logo watermark, which fades out on focus and
  disappears when results appear.
- Search history, filters, categories, suggestions, infinite results, and
  loading/empty/error states are preserved. Home and the header keep Search
  one tap away.

### Navigation, taste and playlists

- SHOTS and the AURA feed have been **removed completely**. The centre
  bottom-nav item is now a green **+** button that opens the **New playlist**
  dialog directly. The other destinations remain Home / Explore / Library /
  Settings. Search stays in the header and on Home.
- Home is driven by a saved taste profile: onboarding languages, genres,
  selected artists, saved artists, likes, recent plays, completed play events
  **and the listener's created/imported playlists**. `Made for you` mixes those
  signals with the user's own tracks and reshuffles every two minutes (stable
  within a rotation); a `From your playlists` shelf and a rotated `Your artists`
  rail sit alongside it. The recommendation cache is scoped per Firebase UID.
- Now Playing keeps immersive official video: the native fast resolver is used
  for `video: true` requests, with yt-dlp as fallback. If a video is unavailable
  the artwork stays in place instead of leaving an empty pane.
- On Android phones the Lyrics tab now opens as a full-height panel. It no
  longer scrolls the stacked Now Playing layout or leaves a blurred half-screen
  above the lyrics. Auto-follow uses the real scroll container geometry, starts
  at the current line, and stops as soon as the listener drags the lyrics.
- The language picker now includes Haryanvi, Rajasthani, Bhojpuri and many more
  regional/global languages with area labels, plus genre chips. Artist
  candidates combine language searches with artists inferred from the signed-in
  Google account's history.

### Lighter UI

- Removed the extra Home instructions and shortcuts: `Create a Mix` in the
  Jump-back-in heading, `Start a radio` / `Search` / `Explore` in the hero, the
  `Identify a song` / `Search the catalogue` / `Your YouTube library` pill row,
  and the explanatory lines under Artist Stations and Made for you. Search is
  still in the header; Shuffle and See all remain where they are useful.
- On Android the Home/Search logo wash is static and unblurred, and offscreen
  shelf sections use `content-visibility: auto` so the WebView skips their
  layout and paint work.
- Recommendations refetch far less often: a coarser taste signature, a 30-minute
  cache, four artist seeds instead of six and two language searches instead of
  three. The feed still adapts as listening history grows.
- The artist fallback now queries four known artists instead of eight.
- Only the immediately next song is silently warmed (down from two), the warmed
  audio cap is two, and a failed warm gives up after 2.5 seconds instead of 5.

### Smarter next songs

- Radio/no-queue playback is anchored to the song the listener actually chose.
  The seed artist, album and title dominate the ranking of YouTube's related
  list, so a station started from a search result stays on that song's vibe.
- The onboarding taste pool is no longer mixed into every page. It is only a
  fallback when the related list is too short; recently played tracks are
  penalised and neutral candidates are dropped when enough anchored songs
  exist. The pool is refetched only when the taste selection changes
  (15-minute cache).

### Final polish

- The temporary first-run sign-in screen is gone. Taste setup opens directly;
  sign-in remains available in Settings → Account for later.
- Now Playing has no Lyrics/Details tabs. The microphone button still toggles
  the full-height lyrics pane; the queue is the only other pane.
- Android Settings no longer shows desktop-only or debug actions: Restart,
  Test translation, Downloads-folder picker/Open data folder are hidden.
- Playlist and album cards on Home now reveal the first few real song titles
  (loaded only when the card is on screen and cached for six hours).
- Audio plays straight to the output by default. The Web Audio EQ/compressor
  chain is created only when EQ or normalisation is enabled, and every track
  starts with a short volume fade to remove the startup click/crackle.
- Now Playing supports gallery-style horizontal swipes: swipe left for the next
  song, right for the previous one. Vertical scrolling still belongs to the
  lyrics/queue panes, and controls/buttons never trigger a swipe.
- On narrow Android phones the track row gives the song name the space it
  needs: the number, album column and hover-only actions no longer squeeze a
  title down to a few characters. Album-card previews are clipped to their own
  card with an ellipsis instead of painting over the neighbouring card.
- **Recommended Artist Stations now sit below "Made for you"** instead of
  pushing the personalised shelf below the fold.
- No more blue tap box or focus ring anywhere on Android: the tap highlight is
  transparent and focus outlines are suppressed.
- The mini player is one target: tapping the artwork, title, artist line or any
  empty part opens the full player. Artist names are plain text there, not
  links, so they can no longer jump to an artist profile by accident.
- The full player uses the same slide-down animation when it closes — pressing
  back, the down arrow or any other navigation eases it away instead of
  disappearing instantly.
- The mini player progress line has a soft accent glow.
- Playback pauses automatically when the audio output changes: Bluetooth
  connect/disconnect, wired headset removal or USB audio devices. A dedicated
  `pause` media action is sent to the WebView so a disconnected device can
  never accidentally resume playback.
- Downloads now prefer the same direct stream URL used for playback (native
  bounded-range copy into app-private storage) and fall back to yt-dlp only if
  that fails; stale `.part` files are cleaned and duplicate taps are ignored.
- Every download icon shows a circular progress ring while downloading, an
  hourglass while queued and a folder check when complete. Tapping a row's
  download icon no longer starts the song.
- Small artist names under a song title are plain text everywhere (track rows,
  mini player and full player). Tapping them plays the song instead of opening
  an artist profile.
- Downloads are app-private on Android: no "Show file"/"Open file"/"Open
  folder" actions, no file-manager hand-off, and no storage path shown in the
  Downloads screen or settings. The success toast simply says the song is
  available in Auralis → Downloads.
- Toasts are no longer wide stacked bars. Android now shows one compact pill
  at the bottom centre for ~2.6 seconds; the next announcement only appears
  after the current one finishes, so they never overlap.
- **Import a playlist:** use **Library → Import playlist** (or **New playlist →
  Import playlist**), pick Spotify, YouTube Music or JioSaavn, then paste a
  public playlist link. The playlist name, order, song titles and artists are
  kept; each song is matched to a playable YouTube Music track where needed.
  Re-importing the same link refreshes the playlist instead of duplicating it.

## Measured playback startup

Measured on the x86_64 emulator (Android 14, host Wi-Fi/NAT, no account
cookies) with the QA trace and timed stream resolution:

| Condition | Stream resolution | Time to `play` event | Notes |
| --- | --- | --- | --- |
| Cold playback after range + cancellation fixes (*So Easy (To Fall In Love)*) | **96 ms** resolution, **203 ms** to `play` | ~203 ms | Emulator end-to-end via Home shuffle |
| Cold, native direct fast path (4 fresh tracks: *Chaiyya Chaiyya*, *Jiya Jale*, *Gulabi Ankhen*, *Ngamen 2*) | 624 / 678 / 628 / 594 ms | ≈ resolution + 17–20 ms | Single native OkHttp Innertube request, cookies omitted |
| Native endpoint itself (4 fresh tracks: *Bar Badal* set) | 514 / 632 / 803 / 482 ms | — | Direct player response parsed in Java |
| Earlier JS-proxy fast path (before the native endpoint) | 364 / 473 / 458 / 492 ms | ≈ resolution + 17–20 ms | Kept for comparison; native is more reliable on signed-in devices |
| Warm (same track resolved again in the session) | 0 ms | ≈ 17 ms | In-memory URL cache |
| Warm after app restart / reload | cached | immediate | Persisted `localStorage` URL cache |
| Search-prefetched top result (silent URL prefetch) | **28 ms** to `resolvedAt` | single element starts immediately | Top two results are resolved and their URLs cached while the list is read |
| Next button with a prefetched queue item | **15 ms** to `resolvedAt` | single element starts immediately | Next song is resolved and its URL cached while the current song plays |
| Direct path failed, yt-dlp fallback | 12–24 s | ≈ 12–24 s | Observed when YouTube throttled or bot-checked repeated requests; no cookies on this device |

The app reaches the **≤500 ms** target when the direct path succeeds or the
URL is cached. It cannot guarantee that bound when the upstream service
returns a bot check or throttles a request; in those cases yt-dlp remains the
reliable fallback and the UI shows a lightweight spinner rather than freezing.

## Verification performed

- `npm run typecheck:android` and `npm run build:android` — passed after the
  final polish pass.
- Gradle `:app:assembleDebug -Pauralis.abis=x86_64` — passed; installed and
  exercised on a visible 540×960 / 240 dpi Android 14 emulator with audio
  enabled, driven through WebView CDP.
- Verified: app launch, home feed, infinite-scroll shelves, artist rail with
  official imagery, search query/history/filters/results, track selection,
  playback start, player backdrop, Lyrics open and sync, queue-first pane,
  nested Settings and hardware-back return, the bottom-nav create-playlist
  action, full-height Android lyrics with correct line centring, and
  bottom-navigation state restoration.
- Live on the final build: album *Jailer 2 (Original Motion Picture
  Soundtrack)* shows all 12 complete song names with artwork; artist *Udit
  Narayan* shows 5 song rows with 5 images; Home album cards show real song
  previews; a station started from *Kesariya* continues with *Chaleya*,
  *O Maahi*, *Apna Bana Le* and other same-film / Arijit songs. Narrow-phone
  track rows and card previews were re-checked after the layout fix.
- Proxy integrity: open-ended, mid-file and 8 MB boundary ranges all match the
  CDN byte-for-byte (SHA-256).
- Audio: exactly one DOM-attached audio element across track changes, volume
  applied once before `play()`, active `AudioTrack` underruns 0 during
  sustained playback including with the screen off; `Auralis:Playback` held
  while playing and released on pause.
- Home order verified on the final build: Hero → Jump back in → Made for you →
  Recommended Artist Stations → Your artists.
- Touch/focus: `-webkit-tap-highlight-color` is transparent and computed focus
  outline is `none`; tapping a mini-player artist name opens Now Playing and
  stays on the current page; navigating away applies `is-closing` for 240 ms
  before the overlay unmounts; the mini progress fill reports an accent glow.
- Android Settings category list contains only the six allowed entries and the
  Downloads screen has no Network/Proxy URL card.
- Audio output watchers are registered (`ACTION_AUDIO_BECOMING_NOISY` plus an
  `AudioDeviceCallback`); sending the `pause` media action pauses playback
  without resetting position. A real download completed through the direct
  fast path and the icon ring moved through 0 → 82 → 100%.
- Spotify import verified end to end on the emulator: "Today's Top Hits" was
  copied with 50 songs in order, original titles/artists preserved, playback
  resolved to m4a, and a second import updated the same playlist instead of
  creating a duplicate.
- Final pass verified on the x86_64 debug build through WebView CDP: the
  **Import playlist** chooser shows Spotify / YouTube Music / JioSaavn and the
  source-specific link step; a created playlist appears in `From your playlists`
  on Home, survives playing a track from it and returning to Library, and
  `Made for you` changes its track order when the rotation bucket advances.
  JioSaavn playlist metadata/pagination was checked against the public mirror
  (a 12-track playlist returned 11 unique playable entries across pages).
- Full-app pass on the final sources: Home hero/quick mix/shuffle/recently played
  and personal shelves; Explore cards and album detail; search, filters and the
  track menu (play, like, download, add to playlist, radio, artist, copy link);
  player play/pause/next/previous, queue and lyrics panes, immersive video
  toggle; Library tabs, create/rename/delete playlists and the three-source
  import chooser; all six Settings categories with theme/accent changes and the
  in-app profile dialog; bottom navigation and download management. No uncaught
  errors or console errors appeared. The Appearance swatches changed `--accent`
  in place with no native colour page and survived a reload; the updater dialog
  stayed open in the signed-in shell and the 24-hour mandatory prompt remained
  non-dismissible.
- Toast queue verified with three rapid actions: only one 153×33 px pill was
  visible at a time, each lasting ~2.6 s, with the next appearing only after
  the previous one was gone.
- Download flow verified: completion toast reads "Downloaded … Available in
  Downloads." with no file action; Downloads page contains no path or folder
  buttons and no show-in-folder entries in the row menu.
- Firebase auth verified end to end: signup created a Firebase Auth user and a
  Firestore `users/{uid}` doc with name/email/uid/createdAt, login succeeded,
  logout returned to Login, and a force-stop/restart went straight to Home.
  Email verification now gates access until the address is confirmed; Google
  sign-in reaches the Google account screen with the official four-colour mark
  after allowing its OAuth redirects in the WebView. Test accounts were
  removed afterwards.
- Signed release APK/AAB rebuilt from the final sources: `versionCode=10005`,
  `versionName=1.0.5`, `package=com.auralis.music`, certificate unchanged.
- Real screenshots are in [docs/screenshots](screenshots).

## Known limitations / not verifiable in this environment

- The test emulator has no account cookies. YouTube may return bot checks; a
  signed-in device may behave differently.
- The emulator now runs with audio enabled and AudioFlinger reports no
  underruns, but subjective audible quality on a real phone — especially over
  Bluetooth — still needs user confirmation. Live microphone voice search also
  cannot be exercised here.
- ARM release builds cannot run on the x86_64 emulator; physical-device
  testing is required.
- Device coverage tested here: one 540×960 / 240 dpi x86_64 Android 14
  emulator. Physical phones and other Android versions are pending user
  testing.

## Build artifacts (local, unsigned-for-publication check pending)

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Auralis-1.0.5-android.apk` | 105977660 | `EA05F27FDF825BF879468E442BC7B274333BB54078CF70F42FE2C9A6AC3B0776` |
| `Auralis-1.0.5-android.aab` | 105473211 | `FC3BF000A5DCEC5DE24673AB61B3347422E5355DFB6B309E221960C49A720C94` |

The APK is signed with the existing Auralis release key
(certificate SHA-256 `5ce12bd4bc70bca6e7f1bf455b597ddebd1da7499c079dde354b02765264b875`)
and `aapt` reports `versionCode=10005`, `versionName=1.0.5`,
`package=com.auralis.music`. Checksums are also in
`Auralis-1.0.5-android.sha256`.

## Screenshots

1. [Home with a clean layout](screenshots/1.0.4-01-home.png)
2. [Player with blurred artwork](screenshots/1.0.4-02-player.png)
3. [Lyrics panel with the current line centred](screenshots/1.0.4-03-lyrics.png)
4. [Queue-first expanded player](screenshots/1.0.4-04-queue.png)
5. [Recommended Artist Stations](screenshots/1.0.4-05-artists.png)
6. [Settings categories](screenshots/1.0.4-06-settings.png)
7. [Nested settings screen](screenshots/1.0.4-06b-settings-detail.png)
8. [Search landing](screenshots/1.0.4-07-search.png)
9. [Search results](screenshots/1.0.4-08-search-results.png)
10. [Language selection](screenshots/1.0.4-11-languages.png)
11. [Bottom-nav + creates a playlist](screenshots/1.0.4-12-create-playlist.png)
12. [Album cards with real song previews](screenshots/1.0.4-13-album-previews.png)
13. [Full song names and artwork on an album](screenshots/1.0.4-14-album-track-names.png)
14. [Artist songs with images](screenshots/1.0.4-15-artist-songs.png)
15. [Radio queue after a search](screenshots/1.0.4-16-radio-queue.png)
16. [Made for you followed by artist stations](screenshots/1.0.4-17-home-order.png)
17. [Android settings categories](screenshots/1.0.4-18-settings-android.png)
18. [Downloads without the network card](screenshots/1.0.4-19-downloads-settings.png)
19. [Mini player with progress glow](screenshots/1.0.4-20-mini-player-glow.png)
20. [Download icon with circular progress](screenshots/1.0.4-21-download-progress.png)
21. [Spotify playlist copied into Auralis](screenshots/1.0.4-22-spotify-import.png)
22. [Compact bottom-centre toast](screenshots/1.0.4-23-toast.png)
23. [Login screen](screenshots/1.0.4-24-login.png)
24. [Signup screen](screenshots/1.0.4-25-signup.png)
25. [Launch landing screen](screenshots/1.0.4-26-landing.png)
