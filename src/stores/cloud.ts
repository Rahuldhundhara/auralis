import { create } from 'zustand';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type DocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type { PersonalizationPreferences, Track } from '@shared/types';
import { db } from '../lib/firebase';
import { trackThumbnail } from '../lib/image';
import { bumpTaste, emptyTaste, type TasteProfile } from '../lib/taste';

export interface CloudPlaylist {
  id: string;
  name: string;
  cover?: string;
  createdAt?: unknown;
  songs: Track[];
}

interface CloudState {
  uid: string | null;
  liked: Track[];
  history: Track[];
  recent: Track[];
  playlists: CloudPlaylist[];
  skipped: string[];
  taste: TasteProfile | null;
  personalization: PersonalizationPreferences | null;
  /** True once the account document's first snapshot/error has arrived. */
  personalizationLoaded: boolean;
  subscribe: (user: User | null) => void;
  setLike: (track: Track, liked: boolean) => Promise<void>;
  recordPlay: (track: Track) => Promise<void>;
  recordSkip: (track: Track) => Promise<void>;
  noteTaste: (track: Track, kind: 'played' | 'liked' | 'skipped') => Promise<void>;
  syncPersonalization: (prefs: PersonalizationPreferences) => Promise<void>;
  createPlaylist: (name: string, cover?: string) => Promise<void>;
  addSongToPlaylist: (playlistId: string, track: Track) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
}

function trackFromData(id: string, data: Record<string, unknown>): Track {
  const rawImage =
    (typeof data.imageUrl === 'string' && data.imageUrl) ||
    (typeof data.thumbnail === 'string' && data.thumbnail) ||
    (typeof data.thumbnailUrl === 'string' && data.thumbnailUrl) ||
    (typeof data.cover === 'string' && data.cover) ||
    '';
  const imageUrl = rawImage.trim();
  // Some older liked/playlist rows keyed the document separately from the
  // YouTube video id. Use songId/videoId for the artwork URL fallback only;
  // the document id remains the canonical track id for like/unlike paths.
  const artId =
    /^[A-Za-z0-9_-]{11}$/.test(id)
      ? id
      : typeof data.songId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(data.songId)
        ? data.songId
        : typeof data.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(data.videoId)
          ? data.videoId
          : id;
  return {
    id,
    type: 'song',
    title: String(data.title || data.songName || 'Unknown song'),
    artists: [{ name: String(data.artist || data.artists || 'Unknown artist') }],
    duration: Number(data.duration || 0),
    thumbnail: imageUrl || trackThumbnail({ id: artId, source: 'youtube' }),
    source: 'youtube',
  } as Track;
}

function artistLine(track: Track): string {
  return track.artists.map((artist) => artist.name).join(', ') || 'Unknown artist';
}

function baseDoc(track: Track) {
  return {
    songId: track.id,
    title: track.title,
    songName: track.title,
    artist: artistLine(track),
    artists: artistLine(track),
    imageUrl: trackThumbnail(track) || '',
    duration: track.duration || 0,
  };
}

let unsubscribers: Unsubscribe[] = [];

function personalizationFromData(data: Record<string, unknown>): PersonalizationPreferences | null {
  if (data.onboardingCompleted !== true) return null;
  const uiLanguage = typeof data.uiLanguage === 'string' && data.uiLanguage ? data.uiLanguage : 'en';
  const preferredLanguages = Array.isArray(data.preferredLanguages)
    ? data.preferredLanguages.filter((code): code is string => typeof code === 'string' && Boolean(code))
    : [];
  if (!preferredLanguages.length) preferredLanguages.push(uiLanguage);
  const favoriteArtists = Array.isArray(data.favoriteArtists)
    ? (data.favoriteArtists as Array<Record<string, unknown>>)
        .filter((artist) => artist && typeof artist.name === 'string' && artist.name)
        .map((artist) => ({
          id: typeof artist.id === 'string' ? artist.id : undefined,
          name: String(artist.name),
          thumbnail: typeof artist.thumbnail === 'string' ? artist.thumbnail : undefined,
        }))
    : [];
  return {
    onboardingCompleted: true,
    preferredLanguages,
    preferredGenres: Array.isArray(data.preferredGenres)
      ? data.preferredGenres.filter((genre): genre is string => typeof genre === 'string' && Boolean(genre))
      : [],
    favoriteArtists,
    uiLanguage,
  };
}

export const useCloudStore = create<CloudState>((set, get) => ({
  uid: null,
  liked: [],
  history: [],
  recent: [],
  playlists: [],
  skipped: [],
  taste: null,
  personalization: null,
  personalizationLoaded: false,

  subscribe: (user) => {
    unsubscribers.forEach((stop) => stop());
    unsubscribers = [];
    if (!user || !db) {
      set({
        uid: null,
        liked: [],
        history: [],
        recent: [],
        playlists: [],
        skipped: [],
        taste: null,
        personalization: null,
        personalizationLoaded: false,
      });
      return;
    }
    // users/{uid} is a document; subcollections hang off that document.
    const root = doc(db, 'users', user.uid);
    set({ uid: user.uid, personalization: null, personalizationLoaded: false });
    let rootLoaded = false;
    let cachedSnapshot: DocumentSnapshot | null = null;
    let rootFallback: number | undefined;

    const applyRoot = (snapshot: DocumentSnapshot) => {
      const data = snapshot.data();
      set({
        personalization: data ? personalizationFromData(data) : null,
        personalizationLoaded: true,
      });
    };
    const clearRootFallback = () => {
      if (rootFallback !== undefined) {
        window.clearTimeout(rootFallback);
        rootFallback = undefined;
      }
    };

    const stopRoot = onSnapshot(
      root,
      (snapshot) => {
        // A cache-only snapshot can arrive before the server document (for
        // example an empty cache for a returning user on a new device). Do
        // not treat that as authoritative until the server responds, or the
        // app would briefly treat the account as a brand-new onboarding user.
        if (snapshot.metadata.fromCache) {
          cachedSnapshot = snapshot;
          if (!rootLoaded && rootFallback === undefined) {
            rootFallback = window.setTimeout(() => {
              rootFallback = undefined;
              if (rootLoaded) return;
              rootLoaded = true;
              if (cachedSnapshot) applyRoot(cachedSnapshot);
              else set({ personalization: null, personalizationLoaded: true });
            }, 2500);
          }
          return;
        }
        rootLoaded = true;
        clearRootFallback();
        cachedSnapshot = null;
        applyRoot(snapshot);
      },
      () => {
        // Offline or denied: let the app fall back to this account's local
        // cached preferences instead of blocking first-run onboarding.
        rootLoaded = true;
        clearRootFallback();
        set({ personalization: null, personalizationLoaded: true });
      },
    );
    unsubscribers.push(() => {
      clearRootFallback();
      stopRoot();
    });

    unsubscribers.push(
      onSnapshot(collection(root, 'likedSongs'), (snapshot) => {
        set({ liked: snapshot.docs.map((item) => trackFromData(item.id, item.data())) });
      }),
      onSnapshot(query(collection(root, 'history'), orderBy('playedAt', 'desc'), limit(100)), (snapshot) => {
        set({ history: snapshot.docs.map((item) => trackFromData(item.id, item.data())) });
      }),
      onSnapshot(query(collection(root, 'recentSongs'), orderBy('playedAt', 'desc'), limit(20)), (snapshot) => {
        set({ recent: snapshot.docs.map((item) => trackFromData(item.id, item.data())) });
      }),
      onSnapshot(query(collection(root, 'skippedSongs'), orderBy('timestamp', 'desc'), limit(50)), (snapshot) => {
        set({ skipped: snapshot.docs.map((item) => item.id) });
      }),
      onSnapshot(doc(root, 'taste', 'profile'), (snapshot) => {
        const data = snapshot.data();
        if (!data) {
          set({ taste: null });
          return;
        }
        set({
          taste: {
            artists: (data.artists as Record<string, number>) || {},
            languages: (data.languages as Record<string, number>) || {},
            plays: Number(data.plays || 0),
            updatedAt: data.updatedAt,
          },
        });
      }),
      onSnapshot(collection(root, 'playlists'), (snapshot) => {
        const playlists = snapshot.docs.map((item) => ({
          id: item.id,
          name: String(item.data().name || 'Untitled playlist'),
          cover: typeof item.data().cover === 'string' ? item.data().cover : undefined,
          createdAt: item.data().createdAt,
          songs: [] as Track[],
        }));
        set({ playlists });
        playlists.forEach((playlist, index) => {
          unsubscribers.push(
            onSnapshot(collection(root, 'playlists', playlist.id, 'songs'), (songsSnapshot) => {
              const songs = songsSnapshot.docs.map((item) => trackFromData(item.id, item.data()));
              set((state) => ({
                playlists: state.playlists.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, songs } : item,
                ),
              }));
            }),
          );
        });
      }),
    );
  },

  setLike: async (track, liked) => {
    const { uid } = get();
    if (!uid || !db) return;
    const ref = doc(db, 'users', uid, 'likedSongs', track.id);
    if (!liked) {
      await deleteDoc(ref);
      return;
    }
    await setDoc(ref, { ...baseDoc(track), timestamp: serverTimestamp() }, { merge: true });
  },

  recordPlay: async (track) => {
    const { uid } = get();
    if (!uid || !db) return;
    const at = serverTimestamp();
    await Promise.all([
      setDoc(doc(db, 'users', uid, 'history', track.id), { ...baseDoc(track), playedAt: at }, { merge: true }),
      setDoc(doc(db, 'users', uid, 'recentSongs', track.id), { ...baseDoc(track), playedAt: at }, { merge: true }),
    ]);
  },

  recordSkip: async (track) => {
    const { uid } = get();
    if (!uid || !db) return;
    await setDoc(
      doc(db, 'users', uid, 'skippedSongs', track.id),
      { ...baseDoc(track), count: 1, timestamp: serverTimestamp() },
      { merge: true },
    );
  },

  noteTaste: async (track, kind) => {
    const { uid, taste } = get();
    if (!uid || !db) return;
    const next = bumpTaste(taste || emptyTaste(), track, kind);
    set({ taste: next });
    await setDoc(
      doc(db, 'users', uid, 'taste', 'profile'),
      {
        artists: next.artists,
        languages: next.languages,
        plays: next.plays,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  },

  syncPersonalization: async (prefs) => {
    const { uid } = get();
    if (!uid || !db) return;
    set({ personalization: prefs, personalizationLoaded: true });
    await setDoc(
      doc(db, 'users', uid),
      {
        onboardingCompleted: prefs.onboardingCompleted,
        preferredLanguages: prefs.preferredLanguages,
        preferredGenres: prefs.preferredGenres,
        favoriteArtists: prefs.favoriteArtists,
        uiLanguage: prefs.uiLanguage,
        personalizationUpdatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  },

  createPlaylist: async (name, cover) => {
    const { uid } = get();
    if (!uid || !db) return;
    await addDoc(collection(db, 'users', uid, 'playlists'), {
      name,
      cover: cover || '',
      createdAt: serverTimestamp(),
    });
  },

  addSongToPlaylist: async (playlistId, track) => {
    const { uid } = get();
    if (!uid || !db) return;
    await setDoc(
      doc(db, 'users', uid, 'playlists', playlistId, 'songs', track.id),
      { ...baseDoc(track), addedAt: serverTimestamp() },
      { merge: true },
    );
  },

  deletePlaylist: async (playlistId) => {
    const { uid } = get();
    if (!uid || !db) return;
    await deleteDoc(doc(db, 'users', uid, 'playlists', playlistId));
  },
}));
