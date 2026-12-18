import { create } from 'zustand';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import type { LocalPlaylist, PlaylistUpdate, TasteArtist, Track } from '@shared/types';
import { db } from '../lib/firebase';
import { trackArtwork } from '../lib/artwork';

/**
 * Cloud library mirrored in Firestore.
 *
 * Layout (everything scoped to the signed-in Firebase Auth UID):
 *   users/{uid}/likedSongs/{songId}   songId, songName, artist, imageUrl, timestamp
 *   users/{uid}/history/{songId}      songId, songName, artist, imageUrl, playedAt
 *   users/{uid}/recentSongs/{songId}  songId, songName, artist, imageUrl, playedAt
 *   users/{uid}/skippedSongs/{songId} songId, songName, artist, imageUrl, timestamp
 *   users/{uid}/playlists/{playlistId}  name, cover, description, createdAt
 *       └── songs/{songId}              songId, songName, artist, imageUrl, addedAt, track
 */
export interface CloudPlaylist {
  id: string;
  name: string;
  cover?: string;
  description?: string;
  songs: Track[];
}

/** Taste preferences stored at users/{uid}/preferences/taste. */
export interface CloudTaste {
  languages: string[];
  artists: TasteArtist[];
  onboardingComplete: boolean;
  updatedAt?: unknown;
}

interface CloudState {
  uid: string | null;
  ready: boolean;
  liked: Track[];
  history: Track[];
  recent: Track[];
  skipped: Track[];
  playlists: CloudPlaylist[];
  taste: CloudTaste | null;
  connect: (uid: string | null) => void;
  loadTaste: () => Promise<CloudTaste | null>;
  saveTaste: (taste: Omit<CloudTaste, 'updatedAt'>) => Promise<void>;
  toggleLike: (track: Track) => Promise<boolean>;
  setLike: (track: Track, liked: boolean) => Promise<void>;
  recordHistory: (track: Track) => Promise<void>;
  recordRecent: (track: Track) => Promise<void>;
  recordSkipped: (track: Track) => Promise<void>;
  createPlaylist: (name: string, cover?: string, description?: string, id?: string) => Promise<CloudPlaylist>;
  updatePlaylist: (playlistId: string, updates: PlaylistUpdate) => Promise<void>;
  addToPlaylist: (playlistId: string, track: Track) => Promise<void>;
  addTracksToPlaylist: (playlistId: string, tracks: Track[]) => Promise<void>;
  removeFromPlaylist: (playlistId: string, songId: string) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
}

interface SongDoc {
  songId?: string;
  songName?: string;
  artist?: string;
  imageUrl?: string;
  track?: string;
  timestamp?: unknown;
  playedAt?: unknown;
  addedAt?: unknown;
}

let unsubs: Unsubscribe[] = [];
let songUnsubs = new Map<string, Unsubscribe>();

function clearListeners() {
  unsubs.forEach((off) => off());
  unsubs = [];
  songUnsubs.forEach((off) => off());
  songUnsubs = new Map();
}

function artistsOf(value: string | undefined): Track['artists'] {
  if (!value) return [];
  return value.split(/,\s*/).filter(Boolean).map((name) => ({ name }));
}

function toTrack(data: SongDoc, fallbackId: string): Track {
  try {
    if (data.track) return JSON.parse(data.track) as Track;
  } catch {
    // Fall through to the flattened fields written by older/other clients.
  }
  return {
    id: data.songId || fallbackId,
    type: 'song',
    title: data.songName || 'Untitled',
    artists: artistsOf(data.artist),
    thumbnail: trackArtwork({ id: fallbackId, thumbnail: data.imageUrl }),
    duration: 0,
    source: 'youtube',
  };
}

function songFields(track: Track, timeKey: 'timestamp' | 'playedAt' | 'addedAt' = 'timestamp') {
  return {
    songId: track.id,
    songName: track.title,
    artist: (track.artists || []).map((artist) => artist.name).join(', '),
    imageUrl: track.thumbnail || '',
    track: JSON.stringify(track),
    [timeKey]: serverTimestamp(),
  };
}

function sortedSongs(snapshot: { docs: Array<{ id: string; data: () => SongDoc }> }): Track[] {
  return snapshot.docs.map((snap) => toTrack(snap.data(), snap.id));
}

export const useCloudStore = create<CloudState>((set, get) => ({
  uid: null,
  ready: false,
  liked: [],
  history: [],
  recent: [],
  skipped: [],
  playlists: [],
  taste: null,

  connect: (uid) => {
    clearListeners();
    if (!uid || !db) {
      set({
        uid: null,
        ready: true,
        liked: [],
        history: [],
        recent: [],
        skipped: [],
        playlists: [],
        taste: null,
      });
      return;
    }
    const firestore: Firestore = db;
    set({ uid, ready: false, taste: null });

    const watch = <T>(
      path: string,
      apply: (tracks: Track[]) => void,
      constraints?: (q: ReturnType<typeof collection>) => ReturnType<typeof query>,
    ) => {
      const base = collection(firestore, path);
      const ref = constraints ? constraints(base) : base;
      unsubs.push(
        onSnapshot(
          ref,
          (snapshot) => apply(sortedSongs(snapshot as { docs: Array<{ id: string; data: () => SongDoc }> })),
          () => set({ ready: true }),
        ),
      );
    };

    watch(`users/${uid}/likedSongs`, (liked) => set({ liked, ready: true }));
    watch(`users/${uid}/history`, (history) => set({ history }), (ref) => query(ref, orderBy('playedAt', 'desc')));
    watch(`users/${uid}/recentSongs`, (recent) => set({ recent }), (ref) => query(ref, orderBy('playedAt', 'desc')));
    watch(`users/${uid}/skippedSongs`, (skipped) => set({ skipped }));

    unsubs.push(
      onSnapshot(
        collection(firestore, `users/${uid}/playlists`),
        (snapshot) => {
          // Re-read playlists keep their already-loaded songs: this collection
          // listener also fires when only a playlist's name/cover changes, and
          // existing per-playlist song listeners will not fire again for that.
          const previousSongs = new Map(get().playlists.map((item) => [item.id, item.songs]));
          const next = snapshot.docs.map((item) => {
            const data = item.data() as { name?: string; cover?: string; description?: string };
            return {
              id: item.id,
              name: data.name || 'Untitled playlist',
              cover: data.cover,
              description: data.description,
              songs: previousSongs.get(item.id) || ([] as Track[]),
            };
          });
          const byId = new Map(next.map((item) => [item.id, item]));
          songUnsubs.forEach((off, key) => {
            if (!byId.has(key)) {
              off();
              songUnsubs.delete(key);
            }
          });
          next.forEach((playlist) => {
            if (songUnsubs.has(playlist.id)) return;
            const off = onSnapshot(
              query(collection(firestore, `users/${uid}/playlists/${playlist.id}/songs`), orderBy('addedAt', 'asc')),
              (songs) => {
                set((state) => ({
                  playlists: state.playlists.map((item) =>
                    item.id === playlist.id ? { ...item, songs: sortedSongs(songs as { docs: Array<{ id: string; data: () => SongDoc }> }) } : item,
                  ),
                }));
              },
              () => undefined,
            );
            songUnsubs.set(playlist.id, off);
          });
          set({ playlists: next, ready: true });
        },
        () => set({ ready: true }),
      ),
    );
  },

  loadTaste: async () => {
    const uid = get().uid;
    if (!uid || !db) return null;
    try {
      const snapshot = await getDoc(doc(db, `users/${uid}/preferences`, 'taste'));
      if (!snapshot.exists()) return null;
      const data = snapshot.data() as Partial<CloudTaste>;
      const taste: CloudTaste = {
        languages: Array.isArray(data.languages) ? data.languages : [],
        artists: Array.isArray(data.artists) ? data.artists : [],
        onboardingComplete: Boolean(data.onboardingComplete),
        updatedAt: data.updatedAt,
      };
      set({ taste });
      return taste;
    } catch {
      return null;
    }
  },

  saveTaste: async (taste) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await setDoc(
      doc(db, `users/${uid}/preferences`, 'taste'),
      { ...taste, updatedAt: serverTimestamp() },
      { merge: true },
    );
    set({ taste: { ...taste, updatedAt: Date.now() } });
  },

  toggleLike: async (track) => {
    const uid = get().uid;
    if (!uid || !db) return false;
    const ref = doc(db, `users/${uid}/likedSongs`, track.id);
    const liked = get().liked.some((item) => item.id === track.id);
    if (liked) await deleteDoc(ref);
    else await setDoc(ref, songFields(track, 'timestamp'));
    return !liked;
  },

  setLike: async (track, liked) => {
    const uid = get().uid;
    if (!uid || !db) return;
    const ref = doc(db, `users/${uid}/likedSongs`, track.id);
    if (liked) await setDoc(ref, songFields(track, 'timestamp'));
    else await deleteDoc(ref);
  },

  recordHistory: async (track) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await setDoc(doc(db, `users/${uid}/history`, track.id), songFields(track, 'playedAt'));
  },

  recordRecent: async (track) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await setDoc(doc(db, `users/${uid}/recentSongs`, track.id), songFields(track, 'playedAt'));
  },

  recordSkipped: async (track) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await setDoc(doc(db, `users/${uid}/skippedSongs`, track.id), songFields(track, 'timestamp'));
  },

  createPlaylist: async (name, cover, description, id) => {
    const uid = get().uid;
    if (!uid || !db) throw new Error('Sign in to create a cloud playlist.');
    id = id || `pl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const playlist: CloudPlaylist = { id, name, cover, description, songs: [] };
    await setDoc(doc(db, `users/${uid}/playlists`, id), {
      name,
      cover: cover || '',
      description: description || '',
      createdAt: serverTimestamp(),
    });
    set((state) => ({ playlists: [playlist, ...state.playlists] }));
    return playlist;
  },

  updatePlaylist: async (playlistId, updates) => {
    const uid = get().uid;
    if (!uid || !db) throw new Error('Sign in to update a cloud playlist.');
    const current = get().playlists.find((item) => item.id === playlistId);
    if (!current) throw new Error('Playlist not found.');
    const name =
      updates.name === undefined ? current.name : updates.name.trim().slice(0, 100) || current.name;
    const description =
      updates.description === undefined
        ? current.description || ''
        : updates.description.trim().slice(0, 500);
    let cover = current.cover;
    if (updates.cover !== undefined) {
      cover = updates.cover.trim();
      if (cover.length > 900_000) throw new Error('Cover image is too large.');
    }
    // Update the mirror first so the cover/name changes instantly even when
    // Firestore is slow or offline; the write below is acknowledged later.
    set((state) => ({
      playlists: state.playlists.map((item) =>
        item.id === playlistId
          ? { ...item, name, description, cover: cover || undefined }
          : item,
      ),
    }));
    const fields: Record<string, string> = {};
    if (updates.name !== undefined) fields.name = name;
    if (updates.description !== undefined) fields.description = description;
    if (updates.cover !== undefined) fields.cover = cover || '';
    if (Object.keys(fields).length) {
      await setDoc(doc(db, `users/${uid}/playlists`, playlistId), fields, { merge: true });
    }
  },

  addToPlaylist: async (playlistId, track) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await setDoc(doc(db, `users/${uid}/playlists/${playlistId}/songs`, track.id), songFields(track, 'addedAt'));
  },

  addTracksToPlaylist: async (playlistId, tracks) => {
    const uid = get().uid;
    if (!uid || !db || !tracks.length) return;
    const firestore: Firestore = db;
    // Firestore caps a batch at 500 writes; keep a margin and mirror the
    // whole imported playlist in a handful of round-trips. Each song gets a
    // strictly increasing timestamp so the cloud copy keeps playlist order.
    const base = Date.now();
    for (let start = 0; start < tracks.length; start += 400) {
      const batch = writeBatch(firestore);
      for (let index = start; index < Math.min(start + 400, tracks.length); index += 1) {
        const track = tracks[index];
        batch.set(
          doc(firestore, `users/${uid}/playlists/${playlistId}/songs`, track.id),
          { ...songFields(track, 'addedAt'), addedAt: Timestamp.fromMillis(base + index) },
        );
      }
      await batch.commit();
    }
  },

  removeFromPlaylist: async (playlistId, songId) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await deleteDoc(doc(db, `users/${uid}/playlists/${playlistId}/songs`, songId));
  },

  deletePlaylist: async (playlistId) => {
    const uid = get().uid;
    if (!uid || !db) return;
    await deleteDoc(doc(db, `users/${uid}/playlists`, playlistId));
    set((state) => ({ playlists: state.playlists.filter((item) => item.id !== playlistId) }));
  },
}));
