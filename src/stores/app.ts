import { create } from 'zustand';
import type {
  AppInfo,
  Card,
  DownloadItem,
  DownloadProgress,
  LibraryData,
  LocalPlaylist,
  PlaylistUpdate,
  SessionState,
  Settings,
  TasteArtist,
  Track,
} from '@shared/types';
import { toast } from './ui';
import { useCloudStore, type CloudPlaylist, type CloudTaste } from './cloud';

interface AppState {
  ready: boolean;
  /** False while the signed-in account's taste preferences are being resolved. */
  tasteReady: boolean;
  settings: Settings;
  library: LibraryData;
  session: SessionState;
  appInfo?: AppInfo;
  init: () => Promise<void>;
  /** Clears device-local data when the signed-in account changes. */
  switchIdentity: (uid: string | null) => Promise<boolean>;
  /** Applies taste preferences hydrated from this user's Firestore doc. */
  applyCloudTaste: (taste: CloudTaste | null) => void;
  setTasteReady: (ready: boolean) => void;
  refreshLibrary: () => Promise<void>;
  refreshSession: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  resetSettings: () => Promise<void>;
  toggleLike: (track: Track) => Promise<boolean>;
  likeTrack: (track: Track) => Promise<void>;
  unlikeTrack: (trackId: string) => Promise<void>;
  isLiked: (trackId: string) => boolean;
  addRecent: (track: Track) => Promise<void>;
  recordEvent: (track: Track, completed: boolean) => Promise<void>;
  createPlaylist: (name: string, description?: string, cover?: string) => Promise<LocalPlaylist>;
  importPlaylist: (
    name: string,
    tracks: Track[],
    description?: string,
    remoteId?: string,
  ) => Promise<LocalPlaylist>;
  renamePlaylist: (id: string, name: string, description?: string) => Promise<LocalPlaylist>;
  updatePlaylist: (id: string, updates: PlaylistUpdate) => Promise<LocalPlaylist>;
  deletePlaylist: (id: string) => Promise<void>;
  addToPlaylist: (id: string, track: Track) => Promise<LocalPlaylist>;
  removeFromPlaylist: (id: string, trackId: string) => Promise<void>;
  reorderPlaylist: (id: string, from: number, to: number) => Promise<void>;
  addSearchHistory: (query: string) => Promise<void>;
  removeSearchHistory: (query: string) => Promise<void>;
  clearSearchHistory: () => Promise<void>;
  clearRecent: () => Promise<void>;
  toggleSaveAlbum: (album: Card) => Promise<void>;
  isAlbumSaved: (id: string) => boolean;
  toggleSaveArtist: (artist: Card) => Promise<void>;
  isArtistSaved: (id: string) => boolean;
  downloadTrack: (track: Track) => Promise<void>;
  removeDownload: (id: string, deleteFile?: boolean) => Promise<void>;
  clearDownloads: (deleteFiles?: boolean) => Promise<void>;
}

const EMPTY_SETTINGS: Settings = {
  theme: 'dark',
  accent: '#10b981',
  language: 'en',
  region: 'US',
  startPage: 'home',
  tasteLanguages: [],
  tasteArtists: [],
  onboardingComplete: false,
  audioQuality: 'auto',
  volume: 0.9,
  muted: false,
  normalize: false,
  crossfadeSec: 0,
  gapless: true,
  eq: { enabled: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, bassBoost: 0, bassFrequency: 80, limiter: true },
  playbackRate: 1,
  skipSilence: false,
  showLyricsInPlayer: true,
  lyricsProviders: [],
  translation: {
    enabled: false,
    provider: 'deepl',
    targetLanguage: 'EN',
    deeplApiKey: '',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiApiKey: '',
    openaiModel: 'gpt-4o-mini',
  },
  downloadDir: '',
  downloadQuality: 'best',
  autoDownloadLiked: false,
  lastfm: { enabled: false, apiKey: '', apiSecret: '', sessionKey: '', username: '', scrobble: true, nowPlaying: true },
  discord: { enabled: false, appId: '', showButtons: true },
  proxy: '',
  trayEnabled: true,
  closeToTray: false,
  hardwareAcceleration: true,
  scrobbleThreshold: 0.5,
  sidebarCollapsed: false,
};

const EMPTY_LIBRARY: LibraryData = {
  liked: [],
  playlists: [],
  recent: [],
  events: [],
  downloads: [],
  savedAlbums: [],
  savedArtists: [],
  searchHistory: [],
};

const EMPTY_SESSION: SessionState = { hasCookies: false, authUser: '0' };

/** Remembers which account owns the device-local library. */
const IDENTITY_KEY = 'auralis.identity.v1';
/** Per-account taste cache so a returning account never sees onboarding flash. */
const TASTE_CACHE_PREFIX = 'auralis.taste.v1.';

interface CachedTaste {
  languages: string[];
  artists: TasteArtist[];
  onboardingComplete: boolean;
}

function readTasteCache(uid: string | null): CachedTaste | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(TASTE_CACHE_PREFIX + uid);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedTaste>;
    return {
      languages: Array.isArray(parsed.languages)
        ? parsed.languages.filter((item): item is string => typeof item === 'string')
        : [],
      artists: Array.isArray(parsed.artists) ? (parsed.artists as TasteArtist[]) : [],
      onboardingComplete: Boolean(parsed.onboardingComplete),
    };
  } catch {
    return null;
  }
}

function writeTasteCache(uid: string | null, taste: CachedTaste): void {
  if (!uid) return;
  try {
    localStorage.setItem(TASTE_CACHE_PREFIX + uid, JSON.stringify(taste));
  } catch {
    // Storage may be blocked; Firestore is still the source of truth.
  }
}

function tasteOf(settings: Settings): CachedTaste {
  return {
    languages: [...(settings.tasteLanguages || [])],
    artists: [...(settings.tasteArtists || [])],
    onboardingComplete: Boolean(settings.onboardingComplete),
  };
}

function playlistFromCloud(playlist: CloudPlaylist): LocalPlaylist {
  return {
    id: playlist.id,
    name: playlist.name,
    description: playlist.description || '',
    cover: playlist.cover,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    tracks: playlist.songs,
  };
}

function resolvedTheme(theme: Settings['theme']): 'dark' | 'light' | 'black' {
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return theme;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const value = hex.replace('#', '').trim();
  if (!/^[0-9a-f]{6}$/i.test(value) && !/^[0-9a-f]{3}$/i.test(value)) return null;
  const full = value.length === 3 ? value.split('').map((char) => char + char).join('') : value;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** Picks whichever text colour has the stronger WCAG ratio on the accent. */
function accentContrast(rgb: [number, number, number]): string {
  const luminance =
    0.2126 * channelLuminance(rgb[0]) +
    0.7152 * channelLuminance(rgb[1]) +
    0.0722 * channelLuminance(rgb[2]);
  const onWhite = 1.05 / (luminance + 0.05);
  const onDark = (luminance + 0.05) / 0.05;
  return onDark >= onWhite ? '#04140d' : '#ffffff';
}

export function applyAppearance(settings: Settings) {
  const theme = resolvedTheme(settings.theme);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  const accent = settings.accent || '#10b981';
  document.documentElement.style.setProperty('--accent', accent);
  const rgb = hexToRgb(accent) || [16, 185, 129];
  document.documentElement.style.setProperty('--accent-rgb', rgb.join(', '));
  document.documentElement.style.setProperty('--accent-contrast', accentContrast(rgb));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f5f4f8' : '#090b0e');
}

let initialized = false;
let eventsBound = false;
let cloudMirrorBound = false;
let systemThemeListener: (() => void) | null = null;
/** Bumped whenever switchIdentity runs, so a staggered init() never restores old taste. */
let identityRevision = 0;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  tasteReady: true,
  settings: EMPTY_SETTINGS,
  library: EMPTY_LIBRARY,
  session: EMPTY_SESSION,
  appInfo: undefined,

  init: async () => {
    if (initialized) return;
    initialized = true;
    const revisionAtStart = identityRevision;
    const [settingsResult, libraryResult, sessionResult, infoResult] = await Promise.allSettled([
      window.auralis.settings.get(),
      window.auralis.library.get(),
      window.auralis.yt.session(),
      window.auralis.app.info(),
    ]);
    const failures: string[] = [];
    const loadedSettings: Settings = settingsResult.status === 'fulfilled' ? settingsResult.value : get().settings;
    // If auth hydration/switchIdentity already resolved this account's taste
    // while init() was loading, never overwrite it with a stale disk copy
    // (including the previous account's taste if identity switched).
    const currentSettings = get().settings;
    const currentHasTaste =
      currentSettings.onboardingComplete ||
      currentSettings.tasteLanguages.length > 0 ||
      currentSettings.tasteArtists.length > 0;
    const keepCurrentTaste = currentHasTaste || identityRevision !== revisionAtStart;
    const settings: Settings = keepCurrentTaste
      ? {
          ...loadedSettings,
          tasteLanguages: currentSettings.tasteLanguages,
          tasteArtists: currentSettings.tasteArtists,
          onboardingComplete: currentSettings.onboardingComplete,
        }
      : loadedSettings;
    const library = libraryResult.status === 'fulfilled' ? libraryResult.value : get().library;
    const session = sessionResult.status === 'fulfilled' ? sessionResult.value : get().session;
    const appInfo = infoResult.status === 'fulfilled' ? infoResult.value : get().appInfo;
    if (settingsResult.status === 'rejected') failures.push('settings');
    if (libraryResult.status === 'rejected') failures.push('library');
    if (sessionResult.status === 'rejected') failures.push('account session');
    if (infoResult.status === 'rejected') failures.push('app diagnostics');

    set({ settings, library, session, appInfo, ready: true });
    applyAppearance(settings);

    if (!cloudMirrorBound) {
      cloudMirrorBound = true;
      useCloudStore.subscribe((cloud) => {
        if (!cloud.uid) return;
        // Everything shown in the library comes from the signed-in user's
        // Firestore tree, never from the previous account's device cache.
        set((state) => ({
          library: {
            ...state.library,
            liked: cloud.liked,
            recent: cloud.recent,
            playlists: cloud.playlists.map(playlistFromCloud),
          },
        }));
      });
    }

    if (settings.sidebarCollapsed) {
      const { useUiStore } = await import('./ui');
      useUiStore.getState().setSidebarCollapsed(true);
    }

    if (!systemThemeListener) {
      const media = window.matchMedia('(prefers-color-scheme: light)');
      systemThemeListener = () => {
        if (get().settings.theme === 'system') applyAppearance(get().settings);
      };
      media.addEventListener('change', systemThemeListener);
    }

    // Event wiring must survive a partial load; otherwise later settings or
    // library writes would never reach this window.
    if (!eventsBound) {
      eventsBound = true;
      window.auralis.events.onSettingsChange((next) => {
        set({ settings: next });
        applyAppearance(next);
      });
      window.auralis.events.onLibraryChange((next) => set({ library: next }));
      window.auralis.events.onSessionChange((next) => set({ session: next }));
      window.auralis.events.onDownloadProgress((progress: DownloadProgress) => {
        const known = get().library.downloads.some((item) => item.id === progress.id);
        if (!known) void get().refreshLibrary();
        set((state) => ({
          library: {
            ...state.library,
            downloads: state.library.downloads.map((item) =>
              item.id === progress.id
                ? {
                    ...item,
                    progress: progress.progress,
                    status: progress.status,
                    error: progress.error,
                    path: progress.path || item.path,
                  }
                : item,
            ),
          },
        }));
        if (progress.status === 'done' || progress.status === 'error') void get().refreshLibrary();
      });
    }

    if (failures.length) {
      // Leave init retryable. Successfully loaded data stays visible.
      initialized = false;
      toast(
        `Auralis started with partial data (could not load ${failures.join(', ')}).`,
        'error',
        { label: 'Retry', onClick: () => void get().init() },
      );
    }
  },

  switchIdentity: async (uid) => {
    const owner = uid || '';
    let previous: string | null = null;
    try {
      previous = localStorage.getItem(IDENTITY_KEY);
    } catch {
      // Storage may be blocked; treat it as an identity change to stay safe.
    }
    if (previous === owner) return false;
    identityRevision += 1;
    // Keep the outgoing account's preferences in its own cache before clearing
    // local state, so signing back in never asks onboarding again.
    if (previous) {
      const current = tasteOf(get().settings);
      if (current.onboardingComplete || current.languages.length || current.artists.length) {
        writeTasteCache(previous, current);
      }
    }
    try {
      localStorage.setItem(IDENTITY_KEY, owner);
    } catch {
      // Ignore; the in-memory reset still prevents cross-account leakage.
    }
    set({ tasteReady: false });
    const empty: LibraryData = JSON.parse(JSON.stringify(EMPTY_LIBRARY)) as LibraryData;
    await window.auralis.library.replace(empty).catch(() => undefined);
    const tastePatch = { tasteLanguages: [], tasteArtists: [], onboardingComplete: false };
    set((state) => ({ library: empty, settings: { ...state.settings, ...tastePatch } }));
    await window.auralis.settings.set(tastePatch).catch(() => undefined);
    const cached = readTasteCache(uid);
    if (cached) {
      const cachedPatch = {
        tasteLanguages: cached.languages,
        tasteArtists: cached.artists,
        onboardingComplete: cached.onboardingComplete,
      };
      set((state) => ({
        settings: { ...state.settings, ...cachedPatch },
        // A completed cached taste is authoritative enough to skip the
        // onboarding gate immediately; an incomplete cache still waits for
        // the server answer from hydrateTaste().
        tasteReady: cached.onboardingComplete ? true : state.tasteReady,
      }));
      await window.auralis.settings.set(cachedPatch).catch(() => undefined);
    }
    return true;
  },

  applyCloudTaste: (taste) => {
    if (!taste) return;
    writeTasteCache(useCloudStore.getState().uid, taste);
    const current = get().settings;
    const sameLanguages =
      current.tasteLanguages.length === taste.languages.length &&
      current.tasteLanguages.every((item) => taste.languages.includes(item));
    const sameArtists = JSON.stringify(current.tasteArtists) === JSON.stringify(taste.artists);
    if (sameLanguages && sameArtists && current.onboardingComplete === taste.onboardingComplete) return;
    const patch = {
      tasteLanguages: taste.languages,
      tasteArtists: taste.artists,
      onboardingComplete: taste.onboardingComplete,
    };
    set((state) => ({ settings: { ...state.settings, ...patch } }));
    // Persist locally without calling updateSettings, which would write the
    // same preferences straight back to Firestore.
    void window.auralis.settings.set(patch).catch(() => undefined);
  },

  setTasteReady: (ready) => {
    if (get().tasteReady === ready) return;
    set({ tasteReady: ready });
  },

  refreshLibrary: async () => {
    const library = await window.auralis.library.get();
    set({ library });
  },

  refreshSession: async () => {
    const session = await window.auralis.yt.session();
    set({ session });
  },

  updateSettings: async (patch) => {
    const optimistic = { ...get().settings, ...patch } as Settings;
    set({ settings: optimistic });
    applyAppearance(optimistic);
    try {
      const settings = await window.auralis.settings.set(patch);
      set({ settings });
      applyAppearance(settings);
      const cloud = useCloudStore.getState();
      if (
        cloud.uid &&
        ('tasteLanguages' in patch || 'tasteArtists' in patch || 'onboardingComplete' in patch)
      ) {
        const taste = tasteOf(settings);
        writeTasteCache(cloud.uid, taste);
        try {
          // Wait briefly for the Firestore write so a completed onboarding is
          // stored on the account before the flow closes, but never trap the
          // user in the dialog if the network is down.
          await withTimeout(cloud.saveTaste(taste), 8000, 'cloud sync timed out');
        } catch (error: any) {
          toast(
            `Saved on this device. Cloud sync failed (${error?.message || error}); it will retry next sign-in.`,
            'info',
          );
        }
      }
    } catch (error: any) {
      toast(`Could not save settings: ${error?.message || error}`, 'error');
    }
  },

  resetSettings: async () => {
    const settings = await window.auralis.settings.reset();
    set({ settings });
    applyAppearance(settings);
    toast('Settings reset to defaults.', 'success');
  },

  isLiked: (trackId) => get().library.liked.some((track) => track.id === trackId),

  likeTrack: async (track) => {
    if (get().isLiked(track.id)) return;
    const library = await window.auralis.library.like(track);
    set({ library });
    void useCloudStore.getState().setLike(track, true).catch(() => undefined);
    if (get().settings.lastfm.enabled && get().settings.lastfm.sessionKey) {
      window.auralis.lastfm.love(track, true).catch(() => {});
    }
  },

  unlikeTrack: async (trackId) => {
    const existing = get().library.liked.find((item) => item.id === trackId) || get().library.recent.find((item) => item.id === trackId);
    const library = await window.auralis.library.unlike(trackId);
    set({ library });
    if (existing) void useCloudStore.getState().setLike(existing, false).catch(() => undefined);
  },

  toggleLike: async (track) => {
    if (get().isLiked(track.id)) {
      await get().unlikeTrack(track.id);
      return false;
    }
    await get().likeTrack(track);
    return true;
  },

  addRecent: async (track) => {
    const library = await window.auralis.library.addRecent(track);
    set({ library });
  },

  recordEvent: async (track, completed) => {
    const library = await window.auralis.library.recordEvent({
      trackId: track.id,
      title: track.title,
      artist: (track.artists || []).map((artist) => artist.name).join(', '),
      album: track.album?.name,
      duration: track.duration,
      completed,
    });
    set({ library });
  },

  createPlaylist: async (name, description, cover) => {
    let playlist = await window.auralis.library.createPlaylist(name, description);
    if (cover) playlist = await window.auralis.library.updatePlaylist(playlist.id, { cover });
    set((state) => ({
      library: { ...state.library, playlists: [playlist, ...state.library.playlists.filter((item) => item.id !== playlist.id)] },
    }));
    void useCloudStore.getState().createPlaylist(name, cover, description, playlist.id).catch(() => undefined);
    return playlist;
  },

  importPlaylist: async (name, tracks, description, remoteId) => {
    const libraryApi = window.auralis.library;
    let playlist: LocalPlaylist;
    if (libraryApi.importPlaylist) {
      playlist = await libraryApi.importPlaylist(name, tracks, description, remoteId);
    } else {
      // Older desktop builds only expose create/add; import one track at a time.
      playlist = await libraryApi.createPlaylist(name, description);
      for (const track of tracks) {
        playlist = await libraryApi.addToPlaylist(playlist.id, track);
      }
    }
    set((state) => ({
      library: {
        ...state.library,
        playlists: [playlist, ...state.library.playlists.filter((item) => item.id !== playlist.id)],
      },
    }));
    void (async () => {
      const cloud = useCloudStore.getState();
      if (!cloud.uid) return;
      await cloud.createPlaylist(name, playlist.cover, description, playlist.id);
      await cloud.addTracksToPlaylist(playlist.id, tracks);
    })().catch(() => undefined);
    return playlist;
  },

  renamePlaylist: async (id, name, description) => get().updatePlaylist(id, { name, description }),

  updatePlaylist: async (id, updates) => {
    if (updates.cover !== undefined && updates.cover.trim().length > 900_000) {
      throw new Error('Cover image is too large.');
    }
    const cloud = useCloudStore.getState();
    const cloudPlaylist = cloud.uid
      ? cloud.playlists.find((item) => item.id === id)
      : undefined;
    let local: LocalPlaylist | undefined;
    try {
      local = await window.auralis.library.updatePlaylist(id, updates);
    } catch (error: any) {
      // Cloud playlists may live only in Firestore (another device created
      // them), so a missing on-disk copy is fine as long as the cloud has it.
      // Any other failure (e.g. cover too large) is a real error.
      if (!cloudPlaylist || !/not found/i.test(error?.message || '')) throw error;
    }
    if (cloudPlaylist) {
      // The cloud store applies the change optimistically. Sync in the
      // background so slow/offline Firestore never keeps the dialog open.
      const savedLocally = Boolean(local);
      void withTimeout(
        useCloudStore.getState().updatePlaylist(id, updates),
        8000,
        'cloud sync timed out',
      ).catch((error: any) => {
        const detail = error?.message || error;
        toast(
          savedLocally
            ? `Saved on this device. Cloud sync failed (${detail}). Check your connection.`
            : `Could not sync the playlist to the cloud (${detail}). Check your connection.`,
          'info',
        );
      });
    }
    if (local) {
      set((state) => ({
        library: {
          ...state.library,
          playlists: state.library.playlists.map((item) => (item.id === id ? local! : item)),
        },
      }));
      return local;
    }
    const updatedCloud = useCloudStore.getState().playlists.find((item) => item.id === id);
    if (updatedCloud) return playlistFromCloud(updatedCloud);
    throw new Error('Playlist not found.');
  },

  deletePlaylist: async (id) => {
    const library = await window.auralis.library.deletePlaylist(id);
    set({ library });
    void useCloudStore.getState().deletePlaylist(id).catch(() => undefined);
  },

  addToPlaylist: async (id, track) => {
    const playlist = await window.auralis.library.addToPlaylist(id, track);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    void useCloudStore.getState().addToPlaylist(id, track).catch(() => undefined);
    return playlist;
  },

  removeFromPlaylist: async (id, trackId) => {
    const playlist = await window.auralis.library.removeFromPlaylist(id, trackId);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    void useCloudStore.getState().removeFromPlaylist(id, trackId).catch(() => undefined);
  },

  reorderPlaylist: async (id, from, to) => {
    const playlist = await window.auralis.library.reorderPlaylist(id, from, to);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
  },

  addSearchHistory: async (query) => {
    if (!query.trim()) return;
    const library = await window.auralis.library.addSearchHistory(query);
    set({ library });
  },

  removeSearchHistory: async (query) => {
    const library = await window.auralis.library.removeSearchHistory(query);
    set({ library });
  },

  clearSearchHistory: async () => {
    const library = await window.auralis.library.clearSearchHistory();
    set({ library });
  },

  clearRecent: async () => {
    const library = await window.auralis.library.clearRecent();
    set({ library });
    toast('Listening history cleared.', 'success');
  },

  isAlbumSaved: (id) => get().library.savedAlbums.some((album) => album.id === id),

  toggleSaveAlbum: async (album) => {
    const saved = get().isAlbumSaved(album.id);
    const library = saved
      ? await window.auralis.library.removeAlbum(album.id)
      : await window.auralis.library.saveAlbum(album);
    set({ library });
    toast(saved ? 'Removed from your library.' : 'Saved to your library.', 'success');
  },

  isArtistSaved: (id) => get().library.savedArtists.some((artist) => artist.id === id),

  toggleSaveArtist: async (artist) => {
    const saved = get().isArtistSaved(artist.id);
    const library = saved
      ? await window.auralis.library.removeArtist(artist.id)
      : await window.auralis.library.saveArtist(artist);
    set({ library });
    toast(saved ? 'Removed artist from your library.' : 'Artist added to your library.', 'success');
  },

  downloadTrack: async (track) => {
    const existing = get().library.downloads.find((item) => item.track.id === track.id && item.status === 'done');
    if (existing?.path) {
      toast('This track is already downloaded.', 'info');
      return;
    }
    toast(`Downloading “${track.title}”…`, 'info');
    try {
      const item = await window.auralis.player.download(track);
      await get().refreshLibrary();
      toast(`Downloaded “${item.track.title}”.`, 'success', {
        label: 'Show file',
        onClick: () => window.auralis.app.showItemInFolder(item.path),
      });
    } catch (error: any) {
      await get().refreshLibrary();
      toast(`Download failed: ${error?.message || error}`, 'error');
    }
  },

  removeDownload: async (id, deleteFile = true) => {
    const downloads = await window.auralis.library.removeDownload(id, deleteFile);
    set((state) => ({ library: { ...state.library, downloads } }));
  },

  clearDownloads: async (deleteFiles = true) => {
    const downloads = await window.auralis.library.clearDownloads(deleteFiles);
    set((state) => ({ library: { ...state.library, downloads } }));
  },

}));

export function downloadForTrack(downloads: DownloadItem[], trackId: string): DownloadItem | undefined {
  return downloads.find((item) => item.track.id === trackId && item.status === 'done');
}
