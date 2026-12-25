import { create } from 'zustand';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type DocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  LocalPlaylist,
  PersonalizationPreferences,
  PlaylistCoverFields,
  Track,
} from '@shared/types';
import { db } from '../lib/firebase';
import { trackThumbnail } from '../lib/image';
import { cleanupUnusedPlaylistCover } from '../lib/playlistCoverStorage';
import { bumpTaste, emptyTaste, type TasteProfile } from '../lib/taste';

export interface CloudPlaylist extends PlaylistCoverFields {
  id: string;
  name: string;
  description?: string;
  cover?: string;
  kind: 'local' | 'cloud';
  createdAt?: unknown;
  updatedAt?: number;
  remoteId?: string;
  songs: Track[];
  /** True once this playlist's songs subcollection snapshot has arrived. */
  songsLoaded?: boolean;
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
  /** True when the profile came from cache/offline and was not server-confirmed. */
  personalizationUnavailable: boolean;
  playlistsLoaded: boolean;
  /** One-time new-account celebration, persisted per account in Firestore. */
  newUserWelcomePending: boolean;
  newUserWelcomeShown: boolean;
  subscribe: (user: User | null) => void;
  setLike: (track: Track, liked: boolean) => Promise<void>;
  recordPlay: (track: Track) => Promise<void>;
  recordSkip: (track: Track) => Promise<void>;
  noteTaste: (track: Track, kind: 'played' | 'liked' | 'skipped') => Promise<void>;
  syncPersonalization: (
    prefs: PersonalizationPreferences,
    options?: { firstOnboarding?: boolean },
  ) => Promise<void>;
  acknowledgeNewUserWelcome: () => Promise<void>;
  syncLocalPlaylistMetadata: (
    playlist: LocalPlaylist,
    previousCoverPath?: string,
  ) => Promise<void>;
  syncLocalPlaylistFull: (
    playlist: LocalPlaylist,
    previousCoverPath?: string,
  ) => Promise<void>;
  createPlaylist: (name: string, cover?: string) => Promise<void>;
  addSongToPlaylist: (playlistId: string, track: Track) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  updateCloudPlaylistCover: (
    playlistId: string,
    fields: PlaylistCoverFields | null,
  ) => Promise<void>;
}

function trackFromData(id: string, data: Record<string, unknown>): Track {
  const rawImage =
    (typeof data.imageUrl === 'string' && data.imageUrl) ||
    (typeof data.thumbnail === 'string' && data.thumbnail) ||
    (typeof data.thumbnailUrl === 'string' && data.thumbnailUrl) ||
    (typeof data.cover === 'string' && data.cover) ||
    '';
  const imageUrl = rawImage.trim();
  const nested =
    data.trackData && typeof data.trackData === 'object'
      ? (data.trackData as Partial<Track>)
      : undefined;
  const nestedArtists = Array.isArray(nested?.artists)
    ? nested!.artists
        .filter((artist) => artist && typeof artist.name === 'string' && artist.name.trim())
        .map((artist) => ({
          ...(artist.id ? { id: String(artist.id) } : {}),
          name: String(artist.name),
          ...(artist.thumbnail ? { thumbnail: String(artist.thumbnail) } : {}),
        }))
    : [];
  const fallbackArtists = [{ name: String(data.artist || data.artists || 'Unknown artist') }];
  if (nested) {
    return {
      ...nested,
      id,
      type: nested.type === 'video' || nested.type === 'episode' ? nested.type : 'song',
      title: String(nested.title || data.title || data.songName || 'Unknown song'),
      artists: nestedArtists.length ? nestedArtists : fallbackArtists,
      duration: Number(nested.duration ?? data.duration ?? 0) || 0,
      thumbnail:
        (typeof nested.thumbnail === 'string' && nested.thumbnail) ||
        imageUrl ||
        trackThumbnail({ id, source: 'youtube' }),
      source: nested.source || 'youtube',
    } as Track;
  }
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
    artists: fallbackArtists,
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

function cleanTrack(track: Track): Track {
  // Firestore rejects undefined field values inside nested objects.
  return JSON.parse(JSON.stringify(track)) as Track;
}

let unsubscribers: Unsubscribe[] = [];
const songUnsubscribers = new Map<string, Unsubscribe>();

function timeToMillis(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (
    value &&
    typeof value === 'object' &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    const millis = Number((value as { toMillis: () => number }).toMillis());
    if (Number.isFinite(millis) && millis > 0) return millis;
  }
  if (typeof value === 'string') {
    const millis = Date.parse(value);
    if (Number.isFinite(millis) && millis > 0) return millis;
  }
  return undefined;
}

function hasLegacyPersonalization(data: Record<string, unknown>): boolean {
  return Boolean(
    (Array.isArray(data.preferredLanguages) && data.preferredLanguages.length) ||
      (Array.isArray(data.preferredGenres) && data.preferredGenres.length) ||
      (Array.isArray(data.favoriteArtists) && data.favoriteArtists.length) ||
      data.onboardingComplete === true,
  );
}

function personalizationFromData(data: Record<string, unknown>): PersonalizationPreferences | null {
  // Account-level onboardingCompleted is authoritative. Legacy documents that
  // predate the explicit flag can still be recognized by saved preferences,
  // but an explicit false (a new account) must always run onboarding.
  const explicit = data.onboardingCompleted;
  const completed =
    explicit === true ||
    (explicit === undefined && hasLegacyPersonalization(data));
  if (!completed) return null;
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

function parseCloudPlaylistDoc(item: DocumentSnapshot): CloudPlaylist {
  const data = (item.data() || {}) as Record<string, unknown>;
  const cover = typeof data.cover === 'string' && data.cover ? data.cover : undefined;
  return {
    id: item.id,
    name: String(data.name || 'Untitled playlist'),
    description: typeof data.description === 'string' ? data.description : undefined,
    cover,
    kind: data.kind === 'local' ? 'local' : 'cloud',
    createdAt: data.createdAt,
    updatedAt: timeToMillis(data.updatedAt),
    remoteId: typeof data.remoteId === 'string' && data.remoteId ? data.remoteId : undefined,
    customCover:
      typeof data.customCover === 'string' && data.customCover ? data.customCover : undefined,
    customCoverPath:
      typeof data.customCoverPath === 'string' && data.customCoverPath
        ? data.customCoverPath
        : undefined,
    customCoverHash:
      typeof data.customCoverHash === 'string' && data.customCoverHash
        ? data.customCoverHash
        : undefined,
    customCoverType:
      typeof data.customCoverType === 'string' && data.customCoverType
        ? data.customCoverType
        : undefined,
    customCoverUpdatedAt: timeToMillis(data.customCoverUpdatedAt),
    songs: [],
    songsLoaded: false,
  };
}

export function cloudPlaylistToLocal(playlist: CloudPlaylist, ownerUid: string): LocalPlaylist {
  const created = timeToMillis(playlist.createdAt) || playlist.updatedAt || Date.now();
  const updated = playlist.updatedAt || created;
  const local: LocalPlaylist = {
    id: playlist.id,
    name: playlist.name || 'Imported playlist',
    description: playlist.description || '',
    createdAt: created,
    updatedAt: updated,
    tracks: playlist.songs,
    ownerUid,
  };
  if (playlist.cover) local.cover = playlist.cover;
  if (playlist.remoteId) local.remoteId = playlist.remoteId;
  if (playlist.customCover) {
    local.customCover = playlist.customCover;
    if (playlist.customCoverPath) local.customCoverPath = playlist.customCoverPath;
    if (playlist.customCoverHash) local.customCoverHash = playlist.customCoverHash;
    if (playlist.customCoverType) local.customCoverType = playlist.customCoverType;
    local.customCoverUpdatedAt = playlist.customCoverUpdatedAt || updated;
  }
  return local;
}

function localCoverWrite(fields: PlaylistCoverFields | null | undefined): Record<string, unknown> {
  if (fields && fields.customCover) {
    const out: Record<string, unknown> = { customCover: fields.customCover };
    if (fields.customCoverPath) out.customCoverPath = fields.customCoverPath;
    if (fields.customCoverHash) out.customCoverHash = fields.customCoverHash;
    if (fields.customCoverType) out.customCoverType = fields.customCoverType;
    out.customCoverUpdatedAt = fields.customCoverUpdatedAt || Date.now();
    return out;
  }
  return {
    customCover: deleteField(),
    customCoverPath: deleteField(),
    customCoverHash: deleteField(),
    customCoverType: deleteField(),
    customCoverUpdatedAt: deleteField(),
  };
}

/** Each subscription owns a generation; stale snapshots from a previous account are ignored. */
let cloudGeneration = 0;
/** Serialize taste writes so an older Firestore request cannot finish last. */
let tasteWriteQueue: Promise<void> = Promise.resolve();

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
  personalizationUnavailable: false,
  playlistsLoaded: false,
  newUserWelcomePending: false,
  newUserWelcomeShown: false,

  subscribe: (user) => {
    // A User object can be refreshed without the account changing. Keep the
    // live listeners in that case; tearing them down mid-stream can miss the
    // authoritative server snapshot.
    if (user && db && get().uid === user.uid && unsubscribers.length) return;
    const generation = ++cloudGeneration;
    unsubscribers.forEach((stop) => stop());
    unsubscribers = [];
    songUnsubscribers.forEach((stop) => stop());
    songUnsubscribers.clear();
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
        personalizationUnavailable: false,
        playlistsLoaded: false,
        newUserWelcomePending: false,
        newUserWelcomeShown: false,
      });
      return;
    }
    // users/{uid} is a document; subcollections hang off that document.
    const root = doc(db, 'users', user.uid);
    const isCurrent = () => generation === cloudGeneration && get().uid === user.uid;
    set({
      uid: user.uid,
      liked: [],
      history: [],
      recent: [],
      playlists: [],
      skipped: [],
      taste: null,
      personalization: null,
      personalizationLoaded: false,
      personalizationUnavailable: false,
      playlistsLoaded: false,
      newUserWelcomePending: false,
      newUserWelcomeShown: false,
    });
    let rootLoaded = false;
    let cachedSnapshot: DocumentSnapshot | null = null;
    let rootFallback: number | undefined;

    const applyRoot = (snapshot: DocumentSnapshot) => {
      if (!isCurrent()) return;
      const data = snapshot.data();
      set({
        personalization: data ? personalizationFromData(data) : null,
        personalizationLoaded: true,
        personalizationUnavailable: false,
        newUserWelcomePending: data?.newUserWelcomePending === true,
        newUserWelcomeShown: data?.newUserWelcomeShown === true,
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
        if (!isCurrent()) return;
        // A cache-only snapshot can arrive before the server document (for
        // example an empty cache for a returning user on a new device). Do
        // not treat that as authoritative until the server responds, or the
        // app would briefly treat the account as a brand-new onboarding user.
        if (snapshot.metadata.fromCache) {
          cachedSnapshot = snapshot;
          if (!rootLoaded && rootFallback === undefined) {
            rootFallback = window.setTimeout(() => {
              rootFallback = undefined;
              if (!isCurrent() || rootLoaded) return;
              rootLoaded = true;
              if (cachedSnapshot) {
                applyRoot(cachedSnapshot);
                set({ personalizationUnavailable: true });
              } else {
                set({
                  personalization: null,
                  personalizationLoaded: true,
                  personalizationUnavailable: true,
                });
              }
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
        if (!isCurrent()) return;
        // Offline or denied: let the app fall back to this account's local
        // cached preferences instead of blocking first-run onboarding.
        rootLoaded = true;
        clearRootFallback();
        set({
          personalization: null,
          personalizationLoaded: true,
          personalizationUnavailable: true,
        });
      },
    );
    unsubscribers.push(() => {
      clearRootFallback();
      stopRoot();
    });

    unsubscribers.push(
      onSnapshot(collection(root, 'likedSongs'), (snapshot) => {
        if (!isCurrent()) return;
        set({ liked: snapshot.docs.map((item) => trackFromData(item.id, item.data())) });
      }),
      onSnapshot(query(collection(root, 'history'), orderBy('playedAt', 'desc'), limit(100)), (snapshot) => {
        if (!isCurrent()) return;
        set({ history: snapshot.docs.map((item) => trackFromData(item.id, item.data())) });
      }),
      onSnapshot(query(collection(root, 'recentSongs'), orderBy('playedAt', 'desc'), limit(20)), (snapshot) => {
        if (!isCurrent()) return;
        set({ recent: snapshot.docs.map((item) => trackFromData(item.id, item.data())) });
      }),
      onSnapshot(query(collection(root, 'skippedSongs'), orderBy('timestamp', 'desc'), limit(50)), (snapshot) => {
        if (!isCurrent()) return;
        set({ skipped: snapshot.docs.map((item) => item.id) });
      }),
      onSnapshot(doc(root, 'taste', 'profile'), (snapshot) => {
        if (!isCurrent()) return;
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
      onSnapshot(
        collection(root, 'playlists'),
        (snapshot) => {
          if (!isCurrent()) return;
          const docs = snapshot.docs;
          const activeIds = new Set(docs.map((item) => item.id));
          for (const [id, stop] of [...songUnsubscribers.entries()]) {
            if (activeIds.has(id)) continue;
            stop();
            songUnsubscribers.delete(id);
          }
          const previous = new Map(
            get().playlists.map((playlist) => [
              playlist.id,
              { songs: playlist.songs, loaded: Boolean(playlist.songsLoaded) },
            ]),
          );
          const playlists = docs.map((item) => {
            const parsed = parseCloudPlaylistDoc(item);
            const existing = previous.get(item.id);
            if (existing?.loaded) {
              parsed.songs = existing.songs;
              parsed.songsLoaded = true;
            }
            return parsed;
          });
          set({ playlists, playlistsLoaded: true });
          for (const item of docs) {
            const playlistId = item.id;
            if (songUnsubscribers.has(playlistId)) continue;
            const stop = onSnapshot(
              collection(root, 'playlists', playlistId, 'songs'),
              (songsSnapshot) => {
                if (!isCurrent()) return;
                const songs = songsSnapshot.docs
                  .map((songDoc, index) => ({ songDoc, index }))
                  .sort((a, b) => {
                    const aPos = Number(a.songDoc.data()?.position);
                    const bPos = Number(b.songDoc.data()?.position);
                    const aHas = Number.isFinite(aPos);
                    const bHas = Number.isFinite(bPos);
                    if (aHas && bHas) return aPos - bPos || a.index - b.index;
                    if (aHas) return -1;
                    if (bHas) return 1;
                    return a.index - b.index;
                  })
                  .map(({ songDoc }) => trackFromData(songDoc.id, songDoc.data()));
                set((state) => ({
                  playlists: state.playlists.map((playlist) =>
                    playlist.id === playlistId
                      ? { ...playlist, songs, songsLoaded: true }
                      : playlist,
                  ),
                }));
              },
              () => {
                if (!isCurrent()) return;
                set((state) => ({
                  playlists: state.playlists.map((playlist) =>
                    playlist.id === playlistId ? { ...playlist, songsLoaded: true } : playlist,
                  ),
                }));
              },
            );
            songUnsubscribers.set(playlistId, stop);
          }
        },
        () => {
          if (!isCurrent()) return;
          set({ playlistsLoaded: true });
        },
      ),
    );
  },

  setLike: async (track, liked) => {
    const { uid } = get();
    if (!uid || !db) throw new Error('Sign in to update liked songs.');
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
    const database = db;
    const generation = cloudGeneration;
    const next = bumpTaste(taste || emptyTaste(), track, kind);
    set({ taste: next });
    const data = {
      artists: next.artists,
      languages: next.languages,
      plays: next.plays,
      updatedAt: serverTimestamp(),
    };
    // Multiple play/like/skip events can fire back-to-back. Firestore does
    // not guarantee cross-request completion order, so serialize writes for
    // this account and skip work that belongs to a signed-out/switched user.
    const write = tasteWriteQueue
      .catch(() => {})
      .then(async () => {
        if (generation !== cloudGeneration || get().uid !== uid) return;
        await setDoc(doc(database, 'users', uid, 'taste', 'profile'), data, { merge: true });
      });
    tasteWriteQueue = write;
    await write;
  },

  syncPersonalization: async (prefs, options = {}) => {
    const { uid } = get();
    if (!uid || !db) throw new Error('Sign in to save your preferences.');
    const database = db;
    const firstWelcome = Boolean(options.firstOnboarding) && !get().newUserWelcomeShown;
    // Firestore rejects undefined nested values. Normalizing through JSON also
    // keeps local/cloud preference comparisons stable after reload.
    const clean = JSON.parse(JSON.stringify(prefs)) as PersonalizationPreferences;
    const data: Record<string, unknown> = {
      onboardingCompleted: clean.onboardingCompleted,
      preferredLanguages: clean.preferredLanguages,
      preferredGenres: clean.preferredGenres,
      favoriteArtists: clean.favoriteArtists,
      uiLanguage: clean.uiLanguage,
      personalizationUpdatedAt: serverTimestamp(),
    };
    if (firstWelcome) data.newUserWelcomePending = true;
    await setDoc(doc(database, 'users', uid), data, { merge: true });
    if (get().uid !== uid) return;
    set({
      personalization: clean,
      personalizationLoaded: true,
      personalizationUnavailable: false,
      ...(firstWelcome ? { newUserWelcomePending: true } : {}),
    });
  },

  acknowledgeNewUserWelcome: async () => {
    const { uid } = get();
    if (!uid || !db) return;
    const previous = {
      newUserWelcomePending: get().newUserWelcomePending,
      newUserWelcomeShown: get().newUserWelcomeShown,
    };
    set({ newUserWelcomePending: false, newUserWelcomeShown: true });
    try {
      await setDoc(
        doc(db, 'users', uid),
        {
          newUserWelcomePending: false,
          newUserWelcomeShown: true,
          newUserWelcomeAcknowledgedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      if (get().uid === uid) {
        set({
          newUserWelcomePending: previous.newUserWelcomePending,
          newUserWelcomeShown: previous.newUserWelcomeShown,
        });
      }
      throw error;
    }
  },

  syncLocalPlaylistMetadata: async (playlist, previousCoverPath) => {
    const { uid } = get();
    if (!uid || !db) throw new Error('Sign in to sync your playlist cover.');
    if (playlist.ownerUid && playlist.ownerUid !== uid) {
      throw new Error('That playlist belongs to another account.');
    }
    const ref = doc(db, 'users', uid, 'playlists', playlist.id);
    const coverFields = playlist.customCover
      ? {
          customCover: playlist.customCover,
          customCoverPath: playlist.customCoverPath,
          customCoverHash: playlist.customCoverHash,
          customCoverType: playlist.customCoverType,
          customCoverUpdatedAt: playlist.customCoverUpdatedAt || playlist.updatedAt,
        }
      : null;
    const data: Record<string, unknown> = {
      kind: 'local',
      name: playlist.name,
      description: playlist.description || '',
      cover: playlist.cover || '',
      createdAt: Number(playlist.createdAt) || Date.now(),
      updatedAt: Number(playlist.updatedAt) || Date.now(),
      trackCount: playlist.tracks.length,
      ...localCoverWrite(coverFields),
    };
    if (playlist.remoteId) data.remoteId = playlist.remoteId;
    else data.remoteId = deleteField();
    await setDoc(ref, data, { merge: true });
    if (previousCoverPath && previousCoverPath !== playlist.customCoverPath) {
      await cleanupUnusedPlaylistCover(uid, previousCoverPath);
    }
  },

  syncLocalPlaylistFull: async (playlist, previousCoverPath) => {
    const { uid } = get();
    if (!uid || !db) throw new Error('Sign in to sync your playlists.');
    const database = db;
    if (playlist.ownerUid && playlist.ownerUid !== uid) return;
    await get().syncLocalPlaylistMetadata(playlist, previousCoverPath);
    if (get().uid !== uid) return;
    const songsRef = collection(database, 'users', uid, 'playlists', playlist.id, 'songs');
    const existingSnapshot = await getDocs(songsRef);
    if (get().uid !== uid) return;
    const existing = new Map<string, Record<string, unknown>>(
      existingSnapshot.docs.map((item) => [item.id, item.data() as Record<string, unknown>]),
    );
    let batch = writeBatch(database);
    let ops = 0;
    const flush = async () => {
      if (!ops) return;
      if (get().uid !== uid) {
        // The account changed while this playlist sync was queued. Drop the
        // pending batch instead of writing stale state after the switch.
        batch = writeBatch(database);
        ops = 0;
        return;
      }
      await batch.commit();
      batch = writeBatch(database);
      ops = 0;
    };
    const seen = new Set<string>();
    for (let index = 0; index < playlist.tracks.length; index++) {
      if (get().uid !== uid) return;
      const track = playlist.tracks[index];
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      const clean = cleanTrack(track);
      const previous = existing.get(track.id);
      const previousJson = previous ? JSON.stringify(previous.trackData ?? null) : '';
      const nextJson = JSON.stringify(clean);
      if (previous && Number(previous.position) === index && previousJson === nextJson) continue;
      batch.set(
        doc(songsRef, track.id),
        { ...baseDoc(track), trackData: clean, position: index },
        { merge: true },
      );
      ops++;
      if (ops >= 400) await flush();
    }
    if (get().uid !== uid) return;
    for (const id of existing.keys()) {
      if (seen.has(id)) continue;
      if (get().uid !== uid) return;
      batch.delete(doc(songsRef, id));
      ops++;
      if (ops >= 400) await flush();
    }
    await flush();
  },

  createPlaylist: async (name, cover) => {
    const { uid } = get();
    if (!uid || !db) return;
    await addDoc(collection(db, 'users', uid, 'playlists'), {
      kind: 'cloud',
      name,
      cover: cover || '',
      createdAt: serverTimestamp(),
      updatedAt: Date.now(),
    });
  },

  addSongToPlaylist: async (playlistId, track) => {
    const { uid } = get();
    if (!uid || !db) return;
    await setDoc(
      doc(db, 'users', uid, 'playlists', playlistId, 'songs', track.id),
      { ...baseDoc(track), trackData: cleanTrack(track), addedAt: serverTimestamp() },
      { merge: true },
    );
  },

  deletePlaylist: async (playlistId) => {
    const { uid } = get();
    if (!uid || !db) return;
    const ref = doc(db, 'users', uid, 'playlists', playlistId);
    let oldPath = get().playlists.find((playlist) => playlist.id === playlistId)?.customCoverPath;
    if (!oldPath) {
      try {
        const snapshot = await getDoc(ref);
        const data = snapshot.data();
        if (typeof data?.customCoverPath === 'string') oldPath = data.customCoverPath;
      } catch {
        // Metadata read is only needed for Storage cleanup.
      }
    }
    const songsRef = collection(db, 'users', uid, 'playlists', playlistId, 'songs');
    const songsSnapshot = await getDocs(songsRef);
    let batch = writeBatch(db);
    let ops = 0;
    for (const songDoc of songsSnapshot.docs) {
      batch.delete(songDoc.ref);
      ops++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }
    if (ops) await batch.commit();
    await deleteDoc(ref);
    if (oldPath) await cleanupUnusedPlaylistCover(uid, oldPath);
  },

  updateCloudPlaylistCover: async (playlistId, fields) => {
    const { uid } = get();
    if (!uid || !db) throw new Error('Sign in to sync your playlist cover.');
    const playlist = get().playlists.find((item) => item.id === playlistId);
    if (!playlist || playlist.kind !== 'cloud') throw new Error('Cloud playlist not found.');
    const oldPath = playlist.customCoverPath;
    const now = Math.max(Date.now(), (playlist.updatedAt || 0) + 1);
    const ref = doc(db, 'users', uid, 'playlists', playlistId);
    const data: Record<string, unknown> = {
      kind: 'cloud',
      updatedAt: now,
      ...localCoverWrite(fields),
    };
    await setDoc(ref, data, { merge: true });
    if (get().uid !== uid) return;
    set((state) => ({
      playlists: state.playlists.map((item) => {
        if (item.id !== playlistId) return item;
        const next: CloudPlaylist = { ...item, updatedAt: now };
        delete next.customCover;
        delete next.customCoverPath;
        delete next.customCoverHash;
        delete next.customCoverType;
        delete next.customCoverUpdatedAt;
        if (fields?.customCover) {
          next.customCover = fields.customCover;
          if (fields.customCoverPath) next.customCoverPath = fields.customCoverPath;
          if (fields.customCoverHash) next.customCoverHash = fields.customCoverHash;
          if (fields.customCoverType) next.customCoverType = fields.customCoverType;
          next.customCoverUpdatedAt = fields.customCoverUpdatedAt || now;
        }
        return next;
      }),
    }));
    if (oldPath && oldPath !== fields?.customCoverPath) {
      await cleanupUnusedPlaylistCover(uid, oldPath);
    }
  },
}));
