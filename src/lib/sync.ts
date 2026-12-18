import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
  type Timestamp,
} from 'firebase/firestore';
import type { LocalPlaylist, PlayEvent, Settings, Track } from '@shared/types';
import { getFirebase } from './firebase';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';
import type { AuralisUser } from './firebase';

type CloudTrack = {
  songId: string;
  songName: string;
  artist: string;
  imageUrl: string;
  album: string;
  duration: number;
};

let uid: string | undefined;
let syncEpoch = 0;
let playlistSnapshotSeq = 0;
let syncActive = false;
const unsubscribers: Array<() => void> = [];

/** True only while Firestore listeners are registered for a signed-in user. */
export function isCloudSyncActive(): boolean {
  return syncActive && Boolean(uid);
}

// A Firestore callback is asynchronous: by the time it has read every song
// subcollection, a newer snapshot (or a local edit) may already have landed.
// These markers keep a late callback from replacing fresh local playlists.
const pendingPlaylistWrites = new Set<string>();
const pendingPlaylistDeletes = new Set<string>();
// Session tombstones: deleted ids stay out until a post-delete snapshot
// confirms they are gone from Firestore (no fixed timer).
const deletedPlaylistIds = new Set<string>();
const deleteSeqs = new Map<string, number>();
const recentPlaylistWrites = new Map<string, number>();
const playlistWriteQueue = new Map<string, Promise<void>>();
const RECENT_WRITE_MS = 8000;
const BATCH_LIMIT = 400;

function fail(message: string, error: unknown) {
  console.warn(`[AuralisSync] ${message}`, error);
}

/** Write synced fields through to the native store so native commits converge. */
function writeThroughToNative(update: Partial<ReturnType<typeof useAppStore.getState>['library']>) {
  try {
    void window.auralis?.library?.replaceSyncedData?.(update)?.catch(() => {});
  } catch {
    // Older shells without the bridge method; renderer state still applies.
  }
}

function markPlaylistWritten(playlistId: string) {
  recentPlaylistWrites.set(playlistId, Date.now());
  window.setTimeout(() => {
    if (Date.now() - (recentPlaylistWrites.get(playlistId) || 0) >= RECENT_WRITE_MS) {
      recentPlaylistWrites.delete(playlistId);
    }
  }, RECENT_WRITE_MS + 250);
}

function db(): Firestore {
  return getFirebase().db;
}

function activeUid(): string | undefined {
  return uid || useAuthStore.getState().user?.uid;
}

function userRootDoc() {
  const id = activeUid();
  if (!id) throw new Error('Cloud sync is not active.');
  return doc(db(), 'users', id);
}

function userCollection(path: string) {
  const id = activeUid();
  if (!id) throw new Error('Cloud sync is not active.');
  return collection(db(), 'users', id, path);
}

function artistLine(track: Track): string {
  return (track.artists || []).map((artist) => artist.name).filter(Boolean).join(', ');
}

function cloudTrack(track: Track): CloudTrack {
  return {
    songId: track.id,
    songName: track.title,
    artist: artistLine(track),
    imageUrl: track.thumbnail || '',
    album: track.album?.name || '',
    duration: Number(track.duration) || 0,
  };
}

function toMillis(value: unknown): number {
  if (typeof value === 'number') return value;
  if (value && typeof (value as Timestamp).toMillis === 'function') return (value as Timestamp).toMillis();
  return Date.now();
}

function toTrack(data: Record<string, any>): Track {
  const artists = String(data.artist || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name }));
  return {
    id: String(data.songId || ''),
    type: 'song',
    title: String(data.songName || 'Unknown song'),
    artists,
    album: data.album ? { name: String(data.album) } : undefined,
    duration: Number(data.duration) || 0,
    thumbnail: data.imageUrl ? String(data.imageUrl) : undefined,
    source: 'youtube',
  };
}

function toEvent(data: Record<string, any>): PlayEvent {
  return {
    trackId: String(data.songId || ''),
    title: String(data.songName || ''),
    artist: String(data.artist || ''),
    album: data.album ? String(data.album) : undefined,
    thumbnail: data.imageUrl ? String(data.imageUrl) : undefined,
    duration: Number(data.duration) || 0,
    playedAt: toMillis(data.playedAt),
    completed: Boolean(data.completed),
  };
}

/* ------------------------------------------------------------------ */
/* Local -> Firestore                                                  */
/* ------------------------------------------------------------------ */

export async function pushLike(track: Track, liked: boolean): Promise<void> {
  if (!activeUid()) return;
  const ref = doc(userCollection('likedSongs'), track.id);
  try {
    if (liked) {
      await setDoc(ref, { ...cloudTrack(track), timestamp: serverTimestamp() });
    } else {
      await deleteDoc(ref);
    }
  } catch {
    // Best effort.
  }
}

export async function pushHistory(track: Track, playedAt: number, completed: boolean): Promise<void> {
  if (!activeUid()) return;
  try {
    await setDoc(doc(userCollection('history'), track.id), {
      ...cloudTrack(track),
      playedAt: serverTimestamp(),
      localPlayedAt: playedAt,
      completed,
    });
  } catch {
    // Best effort.
  }
}

export async function pushRecent(track: Track, playedAt: number): Promise<void> {
  if (!activeUid()) return;
  try {
    await setDoc(doc(userCollection('recentSongs'), track.id), {
      ...cloudTrack(track),
      playedAt: serverTimestamp(),
      localPlayedAt: playedAt,
    });
    // Keep at most 20 recent songs in the cloud.
    const items = await getDocs(query(userCollection('recentSongs'), orderBy('playedAt', 'desc')));
    const stale = items.docs.slice(20);
    if (stale.length) {
      const batch = writeBatch(db());
      stale.forEach((entry) => batch.delete(entry.ref));
      await batch.commit();
    }
  } catch {
    // Best effort.
  }
}

export async function pushSkip(track: Track, listened: number): Promise<void> {
  if (!activeUid()) return;
  try {
    await setDoc(doc(userCollection('skippedSongs'), track.id), {
      ...cloudTrack(track),
      skippedAt: serverTimestamp(),
      listenedSeconds: Math.round(listened * 10) / 10,
    });
  } catch {
    // Best effort.
  }
}

async function writePlaylist(playlist: LocalPlaylist, owner: string, epoch: number): Promise<boolean> {
  // A queued write may run after an account switch; never write to the new uid.
  if (activeUid() !== owner || epoch !== syncEpoch || deletedPlaylistIds.has(playlist.id)) return false;
  try {
    const root = doc(userCollection('playlists'), playlist.id);
    const songs = collection(root, 'songs');
    const existing = await getDocs(songs);
    if (activeUid() !== owner || epoch !== syncEpoch || deletedPlaylistIds.has(playlist.id)) return false;
    const keep = new Set(playlist.tracks.map((track) => track.id));
    type Op = (batch: ReturnType<typeof writeBatch>) => void;
    const ops: Op[] = [
      (batch) =>
        batch.set(root, {
          name: playlist.name,
          description: playlist.description || '',
          cover: playlist.cover || playlist.tracks.find((track) => track.thumbnail)?.thumbnail || '',
          coverCustom: Boolean(playlist.coverCustom),
          remoteId: playlist.remoteId || '',
          createdAt: playlist.createdAt,
          updatedAt: serverTimestamp(),
        }),
    ];
    existing.forEach((entry) => {
      if (!keep.has(entry.id)) ops.push((batch) => batch.delete(entry.ref));
    });
    playlist.tracks.forEach((track, index) => {
      ops.push((batch) =>
        batch.set(doc(songs, track.id), { ...cloudTrack(track), addedAt: serverTimestamp(), order: index }),
      );
    });
    // Firestore caps a batch at 500 operations; chunk so large imports land.
    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      if (activeUid() !== owner || epoch !== syncEpoch || deletedPlaylistIds.has(playlist.id)) return false;
      const batch = writeBatch(db());
      ops.slice(i, i + BATCH_LIMIT).forEach((op) => op(batch));
      await batch.commit();
    }
    return true;
  } catch (error) {
    fail(`pushPlaylist ${playlist.id} failed`, error);
    return false;
  }
}

/**
 * Playlist writes are serialized per id. Creating a playlist and immediately
 * adding a song (or importing many songs) otherwise produces overlapping
 * writes where one batch deletes songs the other one just added.
 * Resolves true only when the write actually committed.
 */
export function pushPlaylist(playlist: LocalPlaylist): Promise<boolean> {
  const owner = activeUid();
  if (!owner || deletedPlaylistIds.has(playlist.id)) return Promise.resolve(false);
  const epoch = syncEpoch;
  const id = playlist.id;
  pendingPlaylistWrites.add(id);
  const previous = playlistWriteQueue.get(id) || Promise.resolve();
  let succeeded = false;
  const next: Promise<void> = previous
    .catch(() => undefined)
    .then(async () => {
      succeeded = await writePlaylist(playlist, owner, epoch);
    })
    .finally(() => {
      if (playlistWriteQueue.get(id) === next) {
        playlistWriteQueue.delete(id);
        pendingPlaylistWrites.delete(id);
        if (succeeded) markPlaylistWritten(id);
      }
    });
  playlistWriteQueue.set(id, next);
  return next.then(() => succeeded);
}

export async function deleteCloudPlaylist(playlistId: string): Promise<boolean> {
  const owner = activeUid();
  if (!owner) return false;
  const epoch = syncEpoch;
  pendingPlaylistDeletes.add(playlistId);
  deletedPlaylistIds.add(playlistId);
  deleteSeqs.set(playlistId, playlistSnapshotSeq);
  const previous = playlistWriteQueue.get(playlistId) || Promise.resolve();
  let succeeded = false;
  const next: Promise<void> = previous
    .catch(() => undefined)
    .then(async () => {
      try {
        const root = doc(userCollection('playlists'), playlistId);
        const songs = await getDocs(collection(root, 'songs'));
        if (activeUid() !== owner || epoch !== syncEpoch) return;
        const refs = [...songs.docs.map((entry) => entry.ref), root];
        for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
          if (activeUid() !== owner || epoch !== syncEpoch) return;
          const batch = writeBatch(db());
          refs.slice(i, i + BATCH_LIMIT).forEach((ref) => batch.delete(ref));
          await batch.commit();
        }
        succeeded = true;
      } catch (error) {
        fail(`deleteCloudPlaylist ${playlistId} failed`, error);
      }
    })
    .finally(() => {
      if (playlistWriteQueue.get(playlistId) === next) {
        playlistWriteQueue.delete(playlistId);
        pendingPlaylistDeletes.delete(playlistId);
      }
    });
  playlistWriteQueue.set(playlistId, next);
  return next.then(() => succeeded);
}

/** Remove every cloud recent entry (used by "clear recent"). */
export async function clearCloudRecent(): Promise<boolean> {
  const owner = activeUid();
  if (!owner) return false;
  try {
    const items = await getDocs(userCollection('recentSongs'));
    if (activeUid() !== owner) return false;
    const refs = items.docs.map((entry) => entry.ref);
    for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
      const batch = writeBatch(db());
      refs.slice(i, i + BATCH_LIMIT).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
    return true;
  } catch (error) {
    fail('clearCloudRecent failed', error);
    return false;
  }
}

export async function pushPreferences(settings: Settings): Promise<void> {
  if (!activeUid()) return;
  try {
    await setDoc(
      userRootDoc(),
      {
        tasteLanguages: settings.tasteLanguages || [],
        tasteArtists: settings.tasteArtists || [],
        tasteGenres: settings.tasteGenres || [],
        onboardingComplete: Boolean(settings.onboardingComplete),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch {
    // Best effort.
  }
}

/** Upload the current local library once after sign-in (migration path). */
export async function uploadLocalLibrary(): Promise<void> {
  const state = useAppStore.getState();
  await Promise.all([
    ...state.library.liked.map((track) => pushLike(track, true)),
    ...state.library.playlists.map((playlist) => pushPlaylist(playlist)),
    ...state.library.events.slice(-40).map((event) =>
      pushHistory(
        {
          id: event.trackId,
          type: 'song',
          title: event.title,
          artists: event.artist ? event.artist.split(',').map((name) => ({ name: name.trim() })) : [],
          album: event.album ? { name: event.album } : undefined,
          thumbnail: event.thumbnail,
          duration: event.duration,
          source: 'youtube',
        },
        event.playedAt,
        event.completed,
      ),
    ),
    pushPreferences(state.settings),
  ]);
}

/* ------------------------------------------------------------------ */
/* Firestore -> local (real-time)                                      */
/* ------------------------------------------------------------------ */

function applyLibrary(update: Partial<ReturnType<typeof useAppStore.getState>['library']>) {
  useAppStore.setState((state) => ({ library: { ...state.library, ...update } }));
  // Converge the native store so its next commit cannot clobber cloud data.
  writeThroughToNative(update);
}

function listenLiked() {
  const activeUid = uid;
  const epoch = syncEpoch;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('likedSongs'), orderBy('timestamp', 'desc')),
      (snapshot) => {
        if (uid !== activeUid || epoch !== syncEpoch) return;
        const tracks = snapshot.docs.map((entry) => toTrack(entry.data())).filter((track) => track.id);
        applyLibrary({ liked: tracks });
      },
      (error) => fail('listenLiked failed', error),
    ),
  );
}

function listenHistory() {
  const activeUid = uid;
  const epoch = syncEpoch;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('history'), orderBy('playedAt', 'desc'), limit(200)),
      (snapshot) => {
        if (uid !== activeUid || epoch !== syncEpoch) return;
        const events = snapshot.docs.map((entry) => toEvent(entry.data())).filter((event) => event.trackId);
        applyLibrary({ events });
      },
      (error) => fail('listenHistory failed', error),
    ),
  );
}

function listenRecent() {
  const activeUid = uid;
  const epoch = syncEpoch;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('recentSongs'), orderBy('playedAt', 'desc'), limit(20)),
      (snapshot) => {
        if (uid !== activeUid || epoch !== syncEpoch) return;
        const tracks = snapshot.docs.map((entry) => toTrack(entry.data())).filter((track) => track.id);
        applyLibrary({ recent: tracks.slice(0, 20) });
      },
      (error) => fail('listenRecent failed', error),
    ),
  );
}

function listenPlaylists() {
  const activeUid = uid;
  const epoch = syncEpoch;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('playlists'), orderBy('updatedAt', 'desc')),
      async (snapshot) => {
        const seq = ++playlistSnapshotSeq;
        if (uid !== activeUid || epoch !== syncEpoch) return;
        const playlists: LocalPlaylist[] = [];
        for (const entry of snapshot.docs) {
          if (pendingPlaylistDeletes.has(entry.id) || deletedPlaylistIds.has(entry.id)) continue;
          try {
            const data = entry.data();
            const songs = await getDocs(query(collection(entry.ref, 'songs'), orderBy('order')));
            // Another account (or a new sync session) started while we were reading.
            if (uid !== activeUid || epoch !== syncEpoch) return;
            playlists.push({
              id: entry.id,
              name: String(data.name || 'Untitled playlist'),
              description: String(data.description || ''),
              cover: data.cover || undefined,
              coverCustom: Boolean(data.coverCustom),
              remoteId: data.remoteId || undefined,
              createdAt: toMillis(data.createdAt),
              updatedAt: toMillis(data.updatedAt),
              tracks: songs.docs.map((song) => toTrack(song.data())).filter((track) => track.id),
            });
          } catch (error) {
            // One bad subcollection must not abort the whole apply.
            fail(`listenPlaylists song read ${entry.id} failed`, error);
          }
        }
        // Drop results from an older snapshot; they would hide songs/playlists
        // that were created after that snapshot was taken.
        if (seq !== playlistSnapshotSeq || uid !== activeUid || epoch !== syncEpoch) return;

        // A post-delete snapshot that lacks the id confirms the tombstone.
        const snapshotIds = new Set(snapshot.docs.map((entry) => entry.id));
        for (const id of [...deletedPlaylistIds]) {
          const deleteSeq = deleteSeqs.get(id);
          if (!snapshotIds.has(id) && deleteSeq !== undefined && seq > deleteSeq) {
            deletedPlaylistIds.delete(id);
            deleteSeqs.delete(id);
          }
        }

        const state = useAppStore.getState();
        const cloudIds = new Set(playlists.map((playlist) => playlist.id));
        const merged = playlists
          .filter((cloud) => !deletedPlaylistIds.has(cloud.id) && !pendingPlaylistDeletes.has(cloud.id))
          .map((cloud) => {
            const local = state.library.playlists.find((item) => item.id === cloud.id);
            const fresh =
              pendingPlaylistWrites.has(cloud.id) ||
              (recentPlaylistWrites.get(cloud.id) || 0) > Date.now() - RECENT_WRITE_MS;
            return fresh && local ? local : cloud;
          });
        // Keep a just-created/edited playlist that is not in this snapshot yet.
        for (const local of state.library.playlists) {
          if (cloudIds.has(local.id) || pendingPlaylistDeletes.has(local.id) || deletedPlaylistIds.has(local.id)) {
            continue;
          }
          if (
            pendingPlaylistWrites.has(local.id) ||
            (recentPlaylistWrites.get(local.id) || 0) > Date.now() - RECENT_WRITE_MS
          ) {
            merged.push(local);
          }
        }
        useAppStore.setState((current) => ({ library: { ...current.library, playlists: merged } }));
        writeThroughToNative({ playlists: merged });
        // Ready only once the first playlists snapshot has actually applied.
        useAuthStore.getState().markSyncReady();
      },
      (error) => fail('listenPlaylists failed', error),
    ),
  );
}

function listenPreferences() {
  const activeUid = uid;
  const epoch = syncEpoch;
  unsubscribers.push(
    onSnapshot(userRootDoc(), (snapshot) => {
      if (uid !== activeUid || epoch !== syncEpoch) return;
      // syncReady is set by the first playlists snapshot (see listenPlaylists),
      // not by preferences alone — the splash must not lift onto an empty
      // library while playlists are still loading.
      const data = snapshot.data();
      if (!data) return;
      useAuthStore.getState().setProfile({
        name: typeof data.name === 'string' ? data.name : useAuthStore.getState().user?.name || '',
        photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
        dateOfBirth: typeof data.dateOfBirth === 'string' ? data.dateOfBirth : undefined,
        gender: typeof data.gender === 'string' ? data.gender : undefined,
      });
      useAppStore.setState((state) => ({
        settings: {
          ...state.settings,
          tasteLanguages: Array.isArray(data.tasteLanguages) ? data.tasteLanguages : state.settings.tasteLanguages,
          tasteArtists: Array.isArray(data.tasteArtists) ? data.tasteArtists : state.settings.tasteArtists,
          tasteGenres: Array.isArray(data.tasteGenres) ? data.tasteGenres : state.settings.tasteGenres,
          onboardingComplete:
            typeof data.onboardingComplete === 'boolean' ? data.onboardingComplete : state.settings.onboardingComplete,
        },
      }));
    }, (error) => fail('listenPreferences failed', error)),
  );
}

/** Remove every account-scoped value from the device before another user's data loads. */
export async function clearLocalUserData(): Promise<void> {
  stopCloudSync();
  try {
    await window.auralis.library.clearSyncedData?.();
  } catch {
    // Older shell versions have no bridge method; the renderer store is still cleared.
  }
  useAppStore.setState((state) => ({
    library: { ...state.library, liked: [], playlists: [], recent: [], events: [] },
    settings: {
      ...state.settings,
      tasteLanguages: [],
      tasteArtists: [],
      tasteGenres: [],
      onboardingComplete: false,
    },
  }));
}

export async function startCloudSync(user: AuralisUser): Promise<void> {
  useAuthStore.setState({ syncReady: false });
  const stashKey = `auralis.pendingUpload.${user.uid}`;
  // Migration outbox: snapshot any not-yet-uploaded local data BEFORE the
  // clear wipes it. Only capture from a signed-out state so one account's
  // library can never be uploaded into another account.
  if (!uid) {
    try {
      const local = await window.auralis.library.get();
      if (local.playlists.length || local.liked.length) {
        localStorage.setItem(
          stashKey,
          JSON.stringify({ playlists: local.playlists, liked: local.liked }),
        );
      }
    } catch {
      // No stash: listeners below still hydrate from Firestore.
    }
  }
  await clearLocalUserData();
  syncEpoch += 1;
  playlistSnapshotSeq += 1;
  pendingPlaylistWrites.clear();
  pendingPlaylistDeletes.clear();
  deletedPlaylistIds.clear();
  deleteSeqs.clear();
  recentPlaylistWrites.clear();
  playlistWriteQueue.clear();
  uid = user.uid;
  syncActive = true;
  listenLiked();
  listenHistory();
  listenRecent();
  listenPlaylists();
  listenPreferences();
  // Fallback: never trap the user on the splash if a listener stalls.
  const readyEpoch = syncEpoch;
  window.setTimeout(() => {
    if (syncEpoch === readyEpoch && uid === user.uid) useAuthStore.getState().markSyncReady();
  }, 12000);

  // Upload the stash (idempotent by document id). Keep entries that fail so
  // the next sign-in retries them instead of losing the only copy.
  try {
    const raw = localStorage.getItem(stashKey);
    if (raw) {
      const stash = JSON.parse(raw) as { playlists?: LocalPlaylist[]; liked?: Track[] };
      const results = await Promise.allSettled([
        ...(stash.playlists || []).map((playlist) => pushPlaylist(playlist)),
        ...(stash.liked || []).map((track) => pushLike(track, true)),
      ]);
      if (results.every((result) => result.status === 'fulfilled')) {
        localStorage.removeItem(stashKey);
      }
    }
  } catch {
    // Keep the stash for the next launch.
  }
}

export function stopCloudSync(): void {
  syncEpoch += 1;
  playlistSnapshotSeq += 1;
  syncActive = false;
  playlistWriteQueue.clear();
  pendingPlaylistWrites.clear();
  unsubscribers.splice(0).forEach((unsubscribe) => {
    try {
      unsubscribe();
    } catch {
      // ignore
    }
  });
  uid = undefined;
}
