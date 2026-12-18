import { create } from 'zustand';
import type {
  AppInfo,
  Card,
  DownloadItem,
  DownloadProgress,
  LibraryData,
  LocalPlaylist,
  SessionState,
  Settings,
  Track,
} from '@shared/types';
import { toast } from './ui';
import {
  clearCloudRecent,
  deleteCloudPlaylist,
  isCloudSyncActive,
  pushLike,
  pushPlaylist,
  pushPreferences,
} from '../lib/sync';

/**
 * Native commits must never clobber cloud-synced fields in the renderer.
 * While sync is active, liked/playlists/recent/events are owned by Firestore
 * (updated via listeners + write-through); native payloads only contribute
 * the native-only fields (downloads, saved albums/artists, search history).
 */
function mergeNativeLibrary(current: LibraryData, next: LibraryData): LibraryData {
  if (!isCloudSyncActive()) return next;
  return {
    ...next,
    liked: current.liked,
    playlists: current.playlists,
    recent: current.recent,
    events: current.events,
  };
}

interface AppState {
  ready: boolean;
  settings: Settings;
  library: LibraryData;
  session: SessionState;
  appInfo?: AppInfo;
  init: () => Promise<void>;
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
  createPlaylist: (name: string, description?: string) => Promise<LocalPlaylist>;
  importPlaylist: (
    name: string,
    tracks: Track[],
    description?: string,
    remoteId?: string,
  ) => Promise<LocalPlaylist>;
  renamePlaylist: (id: string, name: string, description?: string) => Promise<LocalPlaylist>;
  setPlaylistCover: (id: string, cover: string) => Promise<void>;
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
  login: () => Promise<SessionState>;
  setCookies: (cookie: string) => Promise<SessionState>;
  clearSession: () => Promise<SessionState>;
}

const EMPTY_SETTINGS: Settings = {
  theme: 'black',
  accent: '#7ee2b8',
  language: 'en',
  region: 'US',
  startPage: 'home',
  audioQuality: 'auto',
  volume: 0.9,
  muted: false,
  normalize: false,
  crossfadeSec: 0,
  gapless: true,
  eq: { enabled: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0 },
  playbackRate: 1,
  skipSilence: false,
  showLyricsInPlayer: true,
  lyricsProviders: [],
  translation: {
    enabled: false,
    provider: 'deepl',
    targetLanguage: 'en',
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
  glassyMode: false,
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

export function applyAppearance(settings: Settings) {
  document.documentElement.classList.toggle('is-glassy', settings.glassyMode !== false);
  const theme = resolvedTheme(settings.theme);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  const accent = settings.accent || '#8ab4f8';
  document.documentElement.style.setProperty('--accent', accent);
  const rgb = hexToRgb(accent) || [138, 180, 248];
  document.documentElement.style.setProperty('--accent-rgb', rgb.join(', '));
  const luminance = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  document.documentElement.style.setProperty('--accent-contrast', luminance > 0.62 ? '#101014' : '#ffffff');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f7f6fa' : '#0b0b10');
}

let initialized = false;
let systemThemeListener: (() => void) | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  settings: EMPTY_SETTINGS,
  library: EMPTY_LIBRARY,
  session: EMPTY_SESSION,
  appInfo: undefined,

  init: async () => {
    if (initialized) return;
    initialized = true;
    try {
      const [settings, library, session, appInfo] = await Promise.all([
        window.auralis.settings.get(),
        window.auralis.library.get(),
        window.auralis.yt.session(),
        window.auralis.app.info(),
      ]);
      set({ settings, library, session, appInfo, ready: true });
      applyAppearance(settings);
      if (settings.sidebarCollapsed) {
        const { useUiStore } = await import('./ui');
        useUiStore.getState().setSidebarCollapsed(true);
      }
      const media = window.matchMedia('(prefers-color-scheme: light)');
      systemThemeListener = () => {
        if (get().settings.theme === 'system') applyAppearance(get().settings);
      };
      media.addEventListener('change', systemThemeListener);

      window.auralis.events.onSettingsChange((next) => {
        set({ settings: next });
        applyAppearance(next);
      });
      window.auralis.events.onLibraryChange((next) =>
        set((state) => ({ library: mergeNativeLibrary(state.library, next) })),
      );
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
        if (progress.status === 'done' || progress.status === 'error' || progress.status === 'cancelled') {
          void get().refreshLibrary();
        }
      });
    } catch (error: any) {
      initialized = false;
      set({ ready: true });
      toast(`Could not load Auralis data: ${error?.message || error}`, 'error');
    }
  },

  refreshLibrary: async () => {
    const library = await window.auralis.library.get();
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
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
      void pushPreferences(settings);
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
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
    void pushLike(track, true);
    if (get().session.hasCookies) {
      window.auralis.yt.rate(track.id, 'like').catch(() => {});
    }
    if (get().settings.lastfm.enabled && get().settings.lastfm.sessionKey) {
      window.auralis.lastfm.love(track, true).catch(() => {});
    }
  },

  unlikeTrack: async (trackId) => {
    const previous = get().library.liked.find((item) => item.id === trackId);
    const library = await window.auralis.library.unlike(trackId);
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
    if (previous) void pushLike(previous, false);
    else void pushLike({ id: trackId, type: 'song', title: trackId, artists: [], duration: 0 }, false);
    if (get().session.hasCookies) {
      window.auralis.yt.rate(trackId, 'none').catch(() => {});
    }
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
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
  },

  recordEvent: async (track, completed) => {
    const library = await window.auralis.library.recordEvent({
      trackId: track.id,
      title: track.title,
      artist: (track.artists || []).map((artist) => artist.name).join(', '),
      album: track.album?.name,
      thumbnail: track.thumbnail,
      duration: track.duration,
      completed,
    });
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
  },

  createPlaylist: async (name, description) => {
    const playlist = await window.auralis.library.createPlaylist(name, description);
    set((state) => ({
      library: { ...state.library, playlists: [playlist, ...state.library.playlists.filter((item) => item.id !== playlist.id)] },
    }));
    void pushPlaylist(playlist);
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
    void pushPlaylist(playlist);
    return playlist;
  },

  renamePlaylist: async (id, name, description) => {
    const playlist = await window.auralis.library.renamePlaylist(id, name, description);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    void pushPlaylist(playlist);
    return playlist;
  },

  setPlaylistCover: async (id, cover) => {
    const library = window.auralis.library;
    if (!library.setPlaylistCover) throw new Error('Cover editing is not available in this build.');
    const playlist = await library.setPlaylistCover(id, cover);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    void pushPlaylist(playlist);
  },

  deletePlaylist: async (id) => {
    await window.auralis.library.deletePlaylist(id);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.filter((item) => item.id !== id),
      },
    }));
    void deleteCloudPlaylist(id);
  },

  addToPlaylist: async (id, track) => {
    const playlist = await window.auralis.library.addToPlaylist(id, track);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    void pushPlaylist(playlist);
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
    void pushPlaylist(playlist);
  },

  reorderPlaylist: async (id, from, to) => {
    const playlist = await window.auralis.library.reorderPlaylist(id, from, to);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    void pushPlaylist(playlist);
  },

  addSearchHistory: async (query) => {
    if (!query.trim()) return;
    const library = await window.auralis.library.addSearchHistory(query);
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
  },

  removeSearchHistory: async (query) => {
    const value = query.trim();
    if (!value) return;
    const libraryApi = window.auralis.library;
    if (libraryApi.removeSearchHistory) {
      const library = await libraryApi.removeSearchHistory(value);
      set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
      return;
    }
    // Older desktop builds only expose clear/add; rebuild the list in order.
    const remaining = get().library.searchHistory.filter(
      (item) => item.toLowerCase() !== value.toLowerCase(),
    );
    await libraryApi.clearSearchHistory();
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      await libraryApi.addSearchHistory(remaining[index]);
    }
    const refreshed = await libraryApi.get();
    set((state) => ({ library: mergeNativeLibrary(state.library, refreshed) }));
  },

  clearSearchHistory: async () => {
    const library = await window.auralis.library.clearSearchHistory();
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
  },

  clearRecent: async () => {
    const library = await window.auralis.library.clearRecent();
    if (isCloudSyncActive()) {
      await clearCloudRecent();
      set((state) => ({ library: { ...state.library, recent: [] } }));
    } else {
      set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
    }
    toast('Listening history cleared.', 'success');
  },

  isAlbumSaved: (id) => get().library.savedAlbums.some((album) => album.id === id),

  toggleSaveAlbum: async (album) => {
    const saved = get().isAlbumSaved(album.id);
    const library = saved
      ? await window.auralis.library.removeAlbum(album.id)
      : await window.auralis.library.saveAlbum(album);
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
    toast(saved ? 'Removed from your library.' : 'Saved to your library.', 'success');
  },

  isArtistSaved: (id) => get().library.savedArtists.some((artist) => artist.id === id),

  toggleSaveArtist: async (artist) => {
    const saved = get().isArtistSaved(artist.id);
    const library = saved
      ? await window.auralis.library.removeArtist(artist.id)
      : await window.auralis.library.saveArtist(artist);
    set((state) => ({ library: mergeNativeLibrary(state.library, library) }));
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
      toast(`Downloaded “${item.track.title}”. Available in Downloads.`, 'success');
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

  login: async () => {
    const session = await window.auralis.yt.login();
    set({ session });
    if (session.hasCookies) toast('Signed in to YouTube Music.', 'success');
    return session;
  },

  setCookies: async (cookie) => {
    const session = await window.auralis.yt.setCookies(cookie);
    set({ session });
    if (session.hasCookies) toast('Cookie added. You are signed in.', 'success');
    else toast('No valid cookies found in that text.', 'error');
    return session;
  },

  clearSession: async () => {
    const session = await window.auralis.yt.clearSession();
    set({ session });
    toast('Signed out of YouTube Music.');
    return session;
  },
}));

export function downloadForTrack(downloads: DownloadItem[], trackId: string): DownloadItem | undefined {
  return downloads.find((item) => item.track.id === trackId && item.status === 'done');
}
