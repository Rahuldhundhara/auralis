# Firestore library sync

Auralis mirrors each signed-in user's listening data into Firestore under their own Firebase Auth UID.
Every path is scoped to `users/{uid}`, so one user can never read or write another user's data.

## Collections

| Path | Written when | Fields |
| --- | --- | --- |
| `users/{uid}/likedSongs/{songId}` | Heart toggled on | `songId`, `songName`, `artist`, `imageUrl`, `track`, `timestamp` |
| `users/{uid}/history/{songId}` | A song plays for more than 5 seconds | `songId`, `songName`, `artist`, `imageUrl`, `track`, `playedAt` |
| `users/{uid}/recentSongs/{songId}` | A song starts playing (last 20 shown at once) | `songId`, `songName`, `artist`, `imageUrl`, `track`, `playedAt` |
| `users/{uid}/skippedSongs/{songId}` | Next pressed within 3 seconds | `songId`, `songName`, `artist`, `imageUrl`, `track`, `timestamp` |
| `users/{uid}/playlists/{playlistId}` | Playlist created or edited (name, description, cover) | `name`, `cover`, `description`, `createdAt` |
| `users/{uid}/playlists/{playlistId}/songs/{songId}` | Song added to a cloud playlist | `songId`, `songName`, `artist`, `imageUrl`, `track`, `addedAt` |
| `users/{uid}/preferences/taste` | Onboarding preferences saved (languages, artists, onboarding flag) | `languages`, `artists`, `onboardingComplete`, `updatedAt` |

`track` is the serialized `Track` object so the app restores full playback metadata; the flat fields mirror it
for other clients and for easy inspection in the console.

Liking a song toggles: clicking Heart on an already-liked song **deletes** the Firestore document.
All lists use real-time `onSnapshot` listeners, so likes and playlist changes from another device update instantly.
Taste onboarding is stored in `preferences/taste`; once `onboardingComplete` is `true` the app never asks again,
even after signing out, signing back in, or moving to another device.

## Setup

1. Firebase Console → **Firestore Database** → **Create database** (production mode).
2. **Rules** tab → paste the contents of [`firestore.rules`](../firestore.rules) → **Publish**.
   The rules allow a user to access only documents below their own `users/{uid}` path.
3. No configuration is needed in the app — it uses the already configured Firebase project from `.env.local`.

Downloads and the YouTube session remain local; only the library data above is synced.
