# Firebase login setup (free Spark plan)

Auralis Android now uses a private account system backed by **Firebase
Authentication (Email/Password + Google)** and **Cloud Firestore**. Everything
below is on the free Spark plan — no paid service is used.

The app is already wired to this project:

- Project name: **Auralis**
- Project ID: `auralis-b8a45`
- Package: `com.auralis.music`
- Account used in Firebase Console: `nuvoreltech@gmail.com`

## 1. Where to put `google-services.json`

```
D:\downloaded\Auralis\Auralis\android\app\google-services.json
```

That file is already present and contains the project's real API key, project
ID, storage bucket and Android app ID. `npm run build:android` copies it into
`android/app/src/main/assets/www/google-services.json`, and the WebView reads
it at runtime through the native bridge (`AuralisNative.firebaseConfig()`).
There is no second hand-maintained config file.

If you ever change Firebase projects:

1. Firebase Console → **Project settings → General → Your apps**
2. Select the Android app with package `com.auralis.music`
3. Click **Download google-services.json**
4. Replace the file at the path above
5. Rebuild the app

## 2. Firebase Console steps (already done for this project)

If you need to recreate them on another project:

1. Go to https://console.firebase.google.com and sign in with
   `nuvoreltech@gmail.com`.
2. Select/create a project (Spark plan is enough).
3. **Build → Authentication → Sign-in method**
   - Enable **Email/Password**
   - Enable **Google**
4. **Authentication → Settings → Authorized domains**
   - Keep `localhost` and `<project>.firebaseapp.com`
   - Add `127.0.0.1` (the WebView is served from `http://127.0.0.1`)
5. **Build → Firestore Database → Create database**
   - Start in **production mode**, region as preferred
   - Do **not** create additional collections manually; the app creates
     `users/<uid>` on signup.
6. **Firestore → Rules** — use these rules (already in place):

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

7. **Project settings → Your apps → Add app → Android**
   - Package name: `com.auralis.music`
   - Download `google-services.json` and put it at the path in section 1.

## 3. What the app stores

### Firestore structure used by the app

```text
users/{uid}                         profile + synced taste preferences
users/{uid}/likedSongs/{songId}     songId, songName, artist, imageUrl, timestamp
users/{uid}/history/{songId}        songId, songName, artist, imageUrl, playedAt, completed
users/{uid}/recentSongs/{songId}    last 20 played songs, playedAt
users/{uid}/skippedSongs/{songId}   Next pressed within 3 seconds, skippedAt
users/{uid}/playlists/{playlistId}  name, description, cover, updatedAt
users/{uid}/playlists/{playlistId}/songs/{songId}
```

Firestore security rules already allow a user to read/write only their own
`users/{uid}` document and everything below it.

On signup the app writes this document:

```text
users/{uid}
  name:       <display name>
  email:      <email>
  uid:        <Firebase Auth UID>
  createdAt:  <server timestamp>
```

Google sign-ins reuse the same document. Email/password accounts must verify
their address before the app unlocks: signup sends a Firebase verification
email, and the app shows a "Check your email" screen with **Resend** and
**I verified my email — continue** buttons. Google accounts are already
verified by Google. The session is kept by Firebase Auth in local WebView
storage, so the app opens directly to Home after a restart. Logging out is in
**Settings → Account → Your Auralis account → Log out**.

For Google sign-in to work inside the WebView, the app allows the Firebase
Auth OAuth redirects to stay in the WebView and the renderer CSP permits
`apis.google.com` / `accounts.google.com`. Do not remove those entries.

## 4. Screens

- **Splash** — checks the Firebase session; goes to Home if signed in,
  otherwise to Login.
- **Login** — email + password, Google button, "Forgot password?" link.
- **Signup** — name, email, password, confirm password.

Validation: valid email format, password ≥ 6 characters, matching confirmation.
All errors are shown in the app's small bottom-centre toast.
