import { useMemo } from 'react';
import { create } from 'zustand';
import type {
  AppInfo,
  Card,
  DownloadItem,
  DownloadProgress,
  LibraryData,
  LocalPlaylist,
  PlaylistCoverFields,
  PlaylistImportFailure,
  PlaylistImportResult,
  Settings,
  Track,
} from '@shared/types';
import { toast } from './ui';
import { useCloudStore } from './cloud';
import { cleanupUnusedPlaylistCover } from '../lib/playlistCoverStorage';

interface AppState {
  ready: boolean;
  settings: Settings;
  library: LibraryData;
  appInfo?: AppInfo;
  init: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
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
    url: string,
    retryItems?: PlaylistImportFailure[],
  ) => Promise<PlaylistImportResult>;
  renamePlaylist: (id: string, name: string, description?: string) => Promise<LocalPlaylist>;
  deletePlaylist: (id: string) => Promise<void>;
  addToPlaylist: (id: string, track: Track) => Promise<LocalPlaylist>;
  removeFromPlaylist: (id: string, trackId: string) => Promise<void>;
  reorderPlaylist: (id: string, from: number, to: number) => Promise<void>;
  setPlaylistCover: (
    id: string,
    fields: PlaylistCoverFields | null,
    kind?: 'local' | 'cloud',
  ) => Promise<void>;
  addSearchHistory: (query: string) => Promise<void>;
  removeSearchHistory: (query: string) => Promise<void>;
  clearSearchHistory: () => Promise<void>;
  clearRecent: () => Promise<void>;
  toggleSaveAlbum: (album: Card) => Promise<void>;
  isAlbumSaved: (id: string) => boolean;
  toggleSaveArtist: (artist: Card) => Promise<void>;
  isArtistSaved: (id: string) => boolean;
  /** One-time move of legacy on-device likes into the signed-in account. */
  migrateLocalLikes: (uid: string) => Promise<void>;
  downloadTrack: (track: Track) => Promise<void>;
  removeDownload: (id: string, deleteFile?: boolean) => Promise<void>;
  clearDownloads: (deleteFiles?: boolean) => Promise<void>;
}

const EMPTY_SETTINGS: Settings = {
  theme: 'dark',
  accent: '#28b463',
  language: 'en',
  region: 'US',
  startPage: 'home',
  audioQuality: 'auto',
  volume: 0.9,
  muted: false,
  normalize: false,
  crossfadeSec: 0,
  gapless: true,
  eq: { enabled: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, bassBoost: 0 },
  playbackRate: 1,
  skipSilence: false,
  showLyricsInPlayer: true,
  lyricsProviders: [],
  translation: {
    enabled: false,
    provider: 'google',
    targetLanguage: 'en',
    deeplApiKey: '',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiApiKey: '',
    openaiModel: 'gpt-4o-mini',
  },
  recognition: {
    acrcloudHost: '',
    acrcloudAccessKey: '',
    acrcloudAccessSecret: '',
  },
  notificationsRead: [],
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
  personalization: {
    onboardingCompleted: false,
    preferredLanguages: [],
    preferredGenres: [],
    favoriteArtists: [],
    uiLanguage: 'en',
  },
  personalizationOwnerUid: '',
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

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0')).join('')}`;
}

function mixChannel(value: number, target: number, weight: number): number {
  return Math.round(value + (target - value) * weight);
}

function relativeLuminance(rgb: [number, number, number]): number {
  const channels = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function applyAppearance(settings: Settings) {
  const theme = resolvedTheme(settings.theme);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  const accent = settings.accent || '#28b463';
  const rgb = hexToRgb(accent) || [40, 180, 99];
  const light = rgb.map((channel) => mixChannel(channel, 255, 0.28)) as [number, number, number];
  const dark = rgb.map((channel) => mixChannel(channel, 0, 0.24)) as [number, number, number];
  const luminance = relativeLuminance(rgb);
  document.documentElement.style.setProperty('--accent', rgbToHex(rgb));
  document.documentElement.style.setProperty('--accent-rgb', rgb.join(', '));
  document.documentElement.style.setProperty('--accent-light', rgbToHex(light));
  document.documentElement.style.setProperty('--accent-light-rgb', light.join(', '));
  document.documentElement.style.setProperty('--accent-dark', rgbToHex(dark));
  document.documentElement.style.setProperty('--accent-dark-rgb', dark.join(', '));
  document.documentElement.style.setProperty('--accent-contrast', luminance > 0.179 ? '#101014' : '#ffffff');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f2f6f1' : '#040604');
}

let initialized = false;
let systemThemeListener: (() => void) | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  settings: EMPTY_SETTINGS,
  library: EMPTY_LIBRARY,
  appInfo: undefined,

  init: async () => {
    if (initialized) return;
    initialized = true;
    try {
      const [settings, library, appInfo] = await Promise.all([
        window.auralis.settings.get(),
        window.auralis.library.get(),
        window.auralis.app.info(),
      ]);
      set({ settings, library, appInfo, ready: true });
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
      window.auralis.events.onLibraryChange((next) => set({ library: next }));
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
    } catch (error: any) {
      initialized = false;
      set({ ready: true });
      toast(`Could not load Auralis data: ${error?.message || error}`, 'error');
    }
  },

  refreshLibrary: async () => {
    const library = await window.auralis.library.get();
    set({ library });
  },

  updateSettings: async (patch) => {
    const optimistic = { ...get().settings, ...patch } as Settings;
    set({ settings: optimistic });
    applyAppearance(optimistic);
    try {
      const settings = await window.auralis.settings.set(patch);
      set({ settings });
      applyAppearance(settings);
      if ('trayEnabled' in patch || 'closeToTray' in patch) {
        void window.auralis.app
          .info()
          .then((appInfo) => set({ appInfo }))
          .catch(() => {});
      }
    } catch (error: any) {
      toast(`Could not save settings: ${error?.message || error}`, 'error');
    }
  },

  resetSettings: async () => {
    const settings = await window.auralis.settings.reset();
    set({ settings });
    applyAppearance(settings);
    void window.auralis.app
      .info()
      .then((appInfo) => set({ appInfo }))
      .catch(() => {});
    toast('Settings reset to defaults.', 'success');
  },

  isLiked: (trackId) => {
    const cloud = useCloudStore.getState();
    if (cloud.uid) return cloud.liked.some((track) => track.id === trackId);
    return get().library.liked.some((track) => track.id === trackId);
  },

  likeTrack: async (track) => {
    const cloud = useCloudStore.getState();
    if (cloud.uid) {
      // Signed-in likes live only in the account, never in the shared
      // on-device library — otherwise they leak to the next account here.
      const targetUid = cloud.uid;
      await cloud.setLike(track, true);
      void cloud.noteTaste(track, 'liked').catch(() => {});
      if (get().settings.autoDownloadLiked && useCloudStore.getState().uid === targetUid) {
        void window.auralis.player
          .download(track)
          .then(() => get().refreshLibrary())
          .catch((error: any) => console.warn('[downloads] liked auto-download failed:', error?.message || error));
      }
      return;
    }
    if (get().isLiked(track.id)) return;
    const library = await window.auralis.library.like(track);
    set({ library });
    if (get().settings.lastfm.enabled && get().settings.lastfm.sessionKey) {
      window.auralis.lastfm.love(track, true).catch(() => {});
    }
  },

  unlikeTrack: async (trackId) => {
    const cloud = useCloudStore.getState();
    if (cloud.uid) {
      const removed = cloud.liked.find((item) => item.id === trackId);
      if (removed) await cloud.setLike(removed, false);
      return;
    }
    const removed = get().library.liked.find((item) => item.id === trackId);
    const library = await window.auralis.library.unlike(trackId);
    set({ library });
    if (removed && get().settings.lastfm.enabled && get().settings.lastfm.sessionKey) {
      window.auralis.lastfm.love(removed, false).catch(() => {});
    }
  },

  migrateLocalLikes: async (uid) => {
    const flag = `auralis.likes.migrated.${uid}`;
    try {
      if (localStorage.getItem(flag)) return;
    } catch {
      return;
    }
    const local = get().library.liked;
    if (!local.length) {
      try {
        localStorage.setItem(flag, '1');
      } catch {}
      return;
    }
    const cloud = useCloudStore.getState();
    if (cloud.uid !== uid) return;
    let failures = 0;
    for (const track of local) {
      if (useCloudStore.getState().uid !== uid) return;
      try {
        await cloud.setLike(track, true);
        // Only remove the local copy after the cloud write succeeded. Failed
        // tracks stay in library.liked so the next sign-in can migrate them
        // instead of silently losing those likes.
        await window.auralis.library.unlike(track.id);
      } catch {
        failures += 1;
      }
    }
    await get().refreshLibrary();
    if (failures === 0 && useCloudStore.getState().uid === uid) {
      try {
        localStorage.setItem(flag, '1');
      } catch {}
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

  createPlaylist: async (name, description) => {
    const uid = useCloudStore.getState().uid || undefined;
    const playlist = await window.auralis.library.createPlaylist(name, description, uid);
    set((state) => ({
      library: { ...state.library, playlists: [playlist, ...state.library.playlists.filter((item) => item.id !== playlist.id)] },
    }));
    if (uid) {
      await useCloudStore
        .getState()
        .syncLocalPlaylistMetadata(playlist)
        .catch((error) => console.warn('[playlists] metadata sync failed:', error));
    }
    return playlist;
  },

  importPlaylist: async (url, retryItems) => {
    const uid = useCloudStore.getState().uid || undefined;
    const result = await window.auralis.library.importPlaylist(url, uid, retryItems);
    await get().refreshLibrary();
    if (uid) {
      try {
        await useCloudStore.getState().syncLocalPlaylistFull(result.playlist);
      } catch (error) {
        console.warn('[playlists] cloud sync failed:', error);
        toast('Imported on this device, but cloud sync failed. Check your connection.', 'error');
      }
    }
    return result;
  },

  renamePlaylist: async (id, name, description) => {
    const playlist = await window.auralis.library.renamePlaylist(id, name, description);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    const cloud = useCloudStore.getState();
    if (cloud.uid && (!playlist.ownerUid || cloud.uid === playlist.ownerUid)) {
      await cloud
        .syncLocalPlaylistMetadata(playlist)
        .catch((error) => console.warn('[playlists] metadata sync failed:', error));
    }
    return playlist;
  },

  deletePlaylist: async (id) => {
    const cloud = useCloudStore.getState();
    const playlist = get().library.playlists.find((item) => item.id === id);
    if (
      cloud.uid &&
      playlist &&
      (!playlist.ownerUid || playlist.ownerUid === cloud.uid)
    ) {
      // Remove the cloud metadata (and its cover references) before deleting
      // locally, so a server snapshot cannot resurrect the playlist.
      await cloud.deletePlaylist(id);
    }
    const library = await window.auralis.library.deletePlaylist(id);
    set({ library });
  },

  addToPlaylist: async (id, track) => {
    const playlist = await window.auralis.library.addToPlaylist(id, track);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    const cloud = useCloudStore.getState();
    if (cloud.uid && (!playlist.ownerUid || cloud.uid === playlist.ownerUid)) {
      await cloud
        .syncLocalPlaylistFull(playlist)
        .catch((error) => console.warn('[playlists] song sync failed:', error));
    }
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
    const cloud = useCloudStore.getState();
    if (cloud.uid && (!playlist.ownerUid || cloud.uid === playlist.ownerUid)) {
      await cloud
        .syncLocalPlaylistFull(playlist)
        .catch((error) => console.warn('[playlists] song sync failed:', error));
    }
  },

  reorderPlaylist: async (id, from, to) => {
    const playlist = await window.auralis.library.reorderPlaylist(id, from, to);
    set((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((item) => (item.id === id ? playlist : item)),
      },
    }));
    const cloud = useCloudStore.getState();
    if (cloud.uid && (!playlist.ownerUid || cloud.uid === playlist.ownerUid)) {
      await cloud
        .syncLocalPlaylistFull(playlist)
        .catch((error) => console.warn('[playlists] song sync failed:', error));
    }
  },

  setPlaylistCover: async (id, fields, kind = 'local') => {
    const cloud = useCloudStore.getState();
    if (kind === 'cloud') {
      try {
        await cloud.updateCloudPlaylistCover(id, fields);
      } catch (error) {
        if (cloud.uid && fields?.customCoverPath) {
          await cleanupUnusedPlaylistCover(cloud.uid, fields.customCoverPath);
        }
        throw error;
      }
      return;
    }

    const playlist = get().library.playlists.find((item) => item.id === id);
    if (!playlist) throw new Error('Playlist not found.');
    const updatedAt = Math.max(Date.now(), (playlist.updatedAt || 0) + 1);
    const next: LocalPlaylist = { ...playlist, updatedAt };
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
      next.customCoverUpdatedAt = fields.customCoverUpdatedAt || updatedAt;
    }

    let cloudSynced = false;
    try {
      if (cloud.uid && (!playlist.ownerUid || cloud.uid === playlist.ownerUid)) {
        await cloud.syncLocalPlaylistMetadata(next, playlist.customCoverPath);
        cloudSynced = true;
      }
      const saved = await window.auralis.library.setPlaylistCover(id, fields, updatedAt);
      set((state) => ({
        library: {
          ...state.library,
          playlists: state.library.playlists.map((item) => (item.id === id ? saved : item)),
        },
      }));
    } catch (error) {
      // If Firestore already points at the new upload, deleting it would leave
      // every device with a broken cover. Keep the object in that case; a local
      // retry can persist the same reference without another upload.
      if (cloud.uid && fields?.customCoverPath && !cloudSynced) {
        await cleanupUnusedPlaylistCover(cloud.uid, fields.customCoverPath);
      }
      throw error;
    }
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
    toast(`Downloading “${track.title}”…`, 'info');
    try {
      const item = await window.auralis.player.download(track);
      await get().refreshLibrary();
      if (item.status === 'paused') {
        toast(`Download paused: “${item.track.title}”.`, 'info');
        return;
      }
      if (item.status !== 'done') return;
      toast(`Downloaded “${item.track.title}”. Available offline in Downloads.`, 'success');
    } catch (error: any) {
      await get().refreshLibrary();
      const message = String(error?.message || error);
      if (/cancelled/i.test(message)) toast('Download cancelled.', 'info');
      else toast(`Download failed: ${message}`, 'error');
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

export type DownloadState =
  | 'none'
  | 'done'
  | 'downloading'
  | 'queued'
  | 'paused'
  | 'error'
  | 'cancelled';

/**
 * One source of truth for download UI. A track can have old failed/cancelled
 * rows alongside a newer completed row, so prefer the state that matters to
 * the user instead of trusting array order.
 */
export function downloadStateForTrack(
  downloads: DownloadItem[],
  trackId: string,
): { state: DownloadState; item?: DownloadItem } {
  const matches = downloads.filter((item) => item.track.id === trackId);
  const order: Exclude<DownloadState, 'none'>[] = [
    'done',
    'downloading',
    'queued',
    'paused',
    'error',
    'cancelled',
  ];
  for (const state of order) {
    const item = matches.find((entry) => entry.status === state);
    if (item) return { state, item };
  }
  return { state: 'none' };
}

export function downloadForTrack(downloads: DownloadItem[], trackId: string): DownloadItem | undefined {
  const { item, state } = downloadStateForTrack(downloads, trackId);
  return state === 'done' ? item : undefined;
}

/** Liked songs for whoever is signed in right now; on-device likes only
 *  apply when nobody is signed in. */
export function useEffectiveLiked(): Track[] {
  const uid = useCloudStore((state) => state.uid);
  const cloudLiked = useCloudStore((state) => state.liked);
  const localLiked = useAppStore((state) => state.library.liked);
  return uid ? cloudLiked : localLiked;
}

/** Playlists visible to the signed-in account. Legacy unowned playlists
 *  stay visible until they are adopted by an account (see App effect). */
export function useVisiblePlaylists(): LocalPlaylist[] {
  const uid = useCloudStore((state) => state.uid);
  const playlists = useAppStore((state) => state.library.playlists);
  return useMemo(
    () =>
      playlists.filter((playlist) => {
        const owner = (playlist as LocalPlaylist & { ownerUid?: string }).ownerUid;
        return !owner || !uid || owner === uid;
      }),
    [playlists, uid],
  );
}
