# Firebase login setup (100% free)

Auralis uses **Firebase Authentication** for its sign-in gate and **Cloud Firestore** to store one small profile
document per user. Everything below runs on the free **Spark** plan — no card, no Blaze upgrade, no paid service.

## Live setup (already configured)

| Item | Value |
| --- | --- |
| Firebase project | `auralis-b8a45` (display name `Auralis`, Spark plan) |
| Web app | `Auralis Desktop` |
| Enabled sign-in methods | Email/Password, Google |
| Disabled | Phone (the app does not offer phone-number login) |
| Authorized domains | `localhost`, `127.0.0.1`, `auralis-b8a45.firebaseapp.com`, `auralis-b8a45.web.app` |
| Firestore database | `(default)`, location `asia-south2`, rules published (users can access only their own `users/<uid>` document) |
| Config location | `.env.local` (git-ignored) — values are public/publishable identifiers, not secrets |

End-to-end verification on this project: signup → Firestore `users/<uid>` document written → email/password login →
cleanup — all passed. Phone verification and SMS MFA are not used.

Email/password signup sends a Firebase verification link; the app waits on a verification screen until the link is
opened. The YouTube Music sign-in flow has been removed entirely — the Google account picture/name shown in the top
bar and sidebar come from Firebase. The Playing Queue is opened from Home's **Queue** button.

### Desktop Google sign-in uses your existing browser login

On desktop, clicking **Google** does **not** open a second sign-in window inside Electron. The app opens a small local
page (`http://127.0.0.1:41799/__/auth/start`) in your **default browser** (Chrome). Because you are already signed into
Google there, the account chooser shows your saved Gmail accounts — pick one and the sign-in is handed back to
Auralis automatically through a one-time local token bridge. The browser tab can then be closed.

- The bridge is loopback-only (`127.0.0.1`) and uses a random one-time nonce, so no other page can submit a token.
- Electron strips COOP/COEP only on Google/Firebase auth domains so the auth popup keeps its opener.
- The renderer CSP allows the Google/GIS scripts and auth iframes.
- Google sign-ins also get a `users/<uid>` profile document in Firestore (created on first launch after sign-in).
- Android keeps the in-app redirect flow; it does not use the browser bridge.

> **Important — `google-services.json`:** this project's UI is a React **web bundle** that runs inside Electron
> (desktop) and an Android WebView. The Firebase **Web SDK** does not read `google-services.json`; that file is only
> used by the native Android Firebase SDK. You therefore do **not** need to place it anywhere in this repository.
> The Web SDK reads the public config values from `.env.local` instead (step 3). If you later add native Android
> Firebase features (FCM, native Crashlytics), you would add `google-services.json` to `android/app/` and apply the
> `com.google.gms.google-services` Gradle plugin — that is not required for login.

---

## Step 1 — Create the Firebase project

1. Go to <https://console.firebase.google.com/> and sign in with a Google account.
2. Click **Add project** (or **Create a project**).
3. Name it e.g. `auralis` — the name only needs to be unique among your own projects.
4. Disable Google Analytics (not needed for login, keeps it simpler and free).
5. Click **Create project**, then **Continue**.

The project starts on the **Spark (free)** plan. Stay on it.

## Step 2 — Register a Web app

1. On the project overview page, click the **Web** icon (`</>`) under "Get started by adding Firebase to your app".
2. Give the app a nickname, e.g. `Auralis Desktop`.
3. **Do not** tick "Also set up Firebase Hosting" unless you want it (not needed).
4. Click **Register app**.
5. Firebase shows a `firebaseConfig` object. Keep this tab open — you need those values in the next step.

## Step 3 — Put the config in `.env.local`

Copy `.env.example` to `.env.local` in the project root and fill in the values from `firebaseConfig`:

```env
VITE_FIREBASE_API_KEY=AIzaSy...your_key...
VITE_FIREBASE_AUTH_DOMAIN=auralis-xxxxx.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=auralis-xxxxx
VITE_FIREBASE_STORAGE_BUCKET=auralis-xxxxx.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789012
VITE_FIREBASE_APP_ID=1:123456789012:web:abcdef123456
```

Mapping:

| `firebaseConfig` field      | `.env.local` variable               |
| --------------------------- | ----------------------------------- |
| `apiKey`                    | `VITE_FIREBASE_API_KEY`             |
| `authDomain`                | `VITE_FIREBASE_AUTH_DOMAIN`         |
| `projectId`                 | `VITE_FIREBASE_PROJECT_ID`          |
| `storageBucket`             | `VITE_FIREBASE_STORAGE_BUCKET`      |
| `messagingSenderId`         | `VITE_FIREBASE_MESSAGING_SENDER_ID` |
| `appId`                     | `VITE_FIREBASE_APP_ID`              |

These values are **public identifiers** (they are shipped in every web app) — they are not secrets. `.env.local` is
git-ignored, so your values stay local. Never put a service-account JSON or private key in this project.

## Step 4 — Enable sign-in methods

In Firebase Console → **Build** → **Authentication** → **Sign-in method**:

1. **Email/Password** → Enable → Save.
2. **Google** → Enable → pick a support email → Save.
3. **Phone** → **leave Disabled**. Auralis does not offer phone-number login — sign-in is email/password or Google only.
4. Under the **Settings** tab → **Authorized domains**, make sure these are present:
   - `localhost` (added by default)
   - `127.0.0.1` — click **Add domain** and enter it. The packaged desktop app serves the UI from
     `http://127.0.0.1:41799` so Firebase accepts sign-in there, and the Android WebView uses
     `http://127.0.0.1:47653`. Firebase authorised domains ignore the port — adding `127.0.0.1` once covers both.
   - You only need to add a real domain if you deploy a web build somewhere.

## Step 5 — Create the Firestore database

1. Firebase Console → **Build** → **Firestore Database** → **Create database**.
2. Choose **Start in production mode** (we will add rules next) and a location near you.
3. Click **Enable**.
4. Go to the **Rules** tab and paste:

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

5. Click **Publish**. This lets a signed-in user read/write only their own `users/<uid>` document.

On signup Auralis writes exactly these fields to `users/<uid>`:

```json
{ "name": "...", "email": "...", "uid": "...", "createdAt": "<server timestamp>" }
```

## Step 6 — Install and run

```bash
npm install
npm run dev            # http://localhost:5173 — Firebase works here
```

For a packaged build:

```bash
npm run build
npx electron-builder --win   # or --linux
```

The packaged app starts a tiny local static server on `127.0.0.1:41799` (a fixed port, so the sign-in session
survives restarts) and loads from there. Google popup sign-in, persistent sessions and (on Android) phone OTP work
normally. No public hosting is required.

### Android

The Android shell loads the same web bundle from its own `http://127.0.0.1:47653` server (`LocalServer.java`, already
a fixed port for local storage). With `127.0.0.1` in the authorised domains list, Firebase Auth works there too.
Both desktop and Android use email/password or Google sign-in; phone-number login is not offered.

## Step 7 — Verify

1. Open the app → **Splash** checks the saved Firebase session.
2. If signed out → **Login** screen. Try Email/Password and Google.
3. Create an account → check Firebase Console → **Authentication → Users** and **Firestore → users** for the new
   document.
4. Close and reopen the app — you should land straight on Home (session persisted).
5. **Settings → Account → Your account → Sign out** — you should return to the Login screen.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `auth/unauthorized-domain` | Add both `localhost` and `127.0.0.1` in Authentication → Settings → Authorized domains. |
| "Firebase is not configured" toast | `.env.local` is missing or incomplete; copy it from `.env.example`, fill all six values, restart the app. |
| Google popup closes immediately / sign-in never completes | Fixed in code: the renderer CSP allows `apis.google.com` scripts and Google/Firebase auth iframes, and the main process strips COOP/COEP response headers on those auth domains so the popup keeps its opener handle. Rebuild the app if an older installed copy still fails. |
| Signup writes nothing to Firestore | Create the Firestore database and publish the rules from step 5. |
| Old `file://` build still asking to log in every time | Rebuild the app so the new local-origin server is included. |

---

## What is stored where

- **Firebase Auth**: email, password hash, Google/phone identity, persistent session (browser local storage).
- **Firestore**: one `users/<uid>` document with name, email, uid and creation time.
- **On this device**: your Auralis library, downloads, settings, and the optional YouTube Music session. Firebase
  never receives those.
