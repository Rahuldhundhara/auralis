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
const unsubscribers: Array<() => void> = [];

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

export async function pushPlaylist(playlist: LocalPlaylist): Promise<void> {
  if (!activeUid()) return;
  try {
    const root = doc(userCollection('playlists'), playlist.id);
    await setDoc(root, {
      name: playlist.name,
      description: playlist.description || '',
      cover: playlist.cover || playlist.tracks.find((track) => track.thumbnail)?.thumbnail || '',
      remoteId: playlist.remoteId || '',
      createdAt: playlist.createdAt,
      updatedAt: serverTimestamp(),
    });
    const songs = collection(root, 'songs');
    const existing = await getDocs(songs);
    const keep = new Set(playlist.tracks.map((track) => track.id));
    const batch = writeBatch(db());
    existing.forEach((entry) => {
      if (!keep.has(entry.id)) batch.delete(entry.ref);
    });
    playlist.tracks.forEach((track, index) => {
      batch.set(doc(songs, track.id), { ...cloudTrack(track), addedAt: serverTimestamp(), order: index });
    });
    await batch.commit();
  } catch {
    // Best effort.
  }
}

export async function deleteCloudPlaylist(playlistId: string): Promise<void> {
  if (!activeUid()) return;
  try {
    const root = doc(userCollection('playlists'), playlistId);
    const songs = await getDocs(collection(root, 'songs'));
    const batch = writeBatch(db());
    songs.forEach((entry) => batch.delete(entry.ref));
    batch.delete(root);
    await batch.commit();
  } catch {
    // Best effort.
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
}

function listenLiked() {
  const activeUid = uid;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('likedSongs'), orderBy('timestamp', 'desc')),
      (snapshot) => {
        if (uid !== activeUid) return;
        const tracks = snapshot.docs.map((entry) => toTrack(entry.data())).filter((track) => track.id);
        applyLibrary({ liked: tracks });
      },
      () => {},
    ),
  );
}

function listenHistory() {
  const activeUid = uid;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('history'), orderBy('playedAt', 'desc'), limit(200)),
      (snapshot) => {
        if (uid !== activeUid) return;
        const events = snapshot.docs.map((entry) => toEvent(entry.data())).filter((event) => event.trackId);
        applyLibrary({ events });
      },
      () => {},
    ),
  );
}

function listenRecent() {
  const activeUid = uid;
  unsubscribers.push(
    onSnapshot(
      query(userCollection('recentSongs'), orderBy('playedAt', 'desc'), limit(20)),
      (snapshot) => {
        if (uid !== activeUid) return;
        const tracks = snapshot.docs.map((entry) => toTrack(entry.data())).filter((track) => track.id);
        applyLibrary({ recent: tracks.slice(0, 20) });
      },
      () => {},
    ),
  );
}

function listenPlaylists() {
  const activeUid = uid;
  unsubscribers.push(
    onSnapshot(query(userCollection('playlists'), orderBy('updatedAt', 'desc')), async (snapshot) => {
      if (uid !== activeUid) return;
      const playlists: LocalPlaylist[] = [];
      for (const entry of snapshot.docs) {
        const data = entry.data();
        const songs = await getDocs(query(collection(entry.ref, 'songs'), orderBy('order')));
        playlists.push({
          id: entry.id,
          name: String(data.name || 'Untitled playlist'),
          description: String(data.description || ''),
          cover: data.cover || undefined,
          remoteId: data.remoteId || undefined,
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
          tracks: songs.docs.map((song) => toTrack(song.data())).filter((track) => track.id),
        });
      }
      if (uid !== activeUid) return;
      applyLibrary({ playlists });
    }, () => {}),
  );
}

function listenPreferences() {
  const activeUid = uid;
  unsubscribers.push(
    onSnapshot(userRootDoc(), (snapshot) => {
      if (uid !== activeUid) return;
      useAuthStore.getState().markSyncReady();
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
    }, () => {}),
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
  await clearLocalUserData();
  uid = user.uid;
  listenLiked();
  listenHistory();
  listenRecent();
  listenPlaylists();
  listenPreferences();
}

export function stopCloudSync(): void {
  unsubscribers.splice(0).forEach((unsubscribe) => {
    try {
      unsubscribe();
    } catch {
      // ignore
    }
  });
  uid = undefined;
}
