import fs from 'node:fs';
import type {
  Card,
  DownloadItem,
  LibraryData,
  LocalPlaylist,
  PlayEvent,
  PlaylistCoverFields,
  Track,
} from '../../shared/types';
import { libraryStore, newId } from './store';

let changeHandler: ((data: LibraryData) => void) | null = null;

export function setLibraryChangeHandler(handler: (data: LibraryData) => void) {
  changeHandler = handler;
}

function commit(data: LibraryData): LibraryData {
  libraryStore.set(data);
  changeHandler?.(data);
  return data;
}

function clip(value: string | undefined, length = 300): string {
  return (value || '').trim().slice(0, length);
}

export const libraryService = {
  get(): LibraryData {
    return libraryStore.get();
  },

  like(track: Track): LibraryData {
    const data = libraryStore.get();
    if (data.liked.some((item) => item.id === track.id)) return data;
    return commit({ ...data, liked: [{ ...track }, ...data.liked] });
  },

  unlike(trackId: string): LibraryData {
    const data = libraryStore.get();
    return commit({ ...data, liked: data.liked.filter((item) => item.id !== trackId) });
  },

  isLiked(trackId: string): boolean {
    return libraryStore.get().liked.some((item) => item.id === trackId);
  },

  addRecent(track: Track): LibraryData {
    const data = libraryStore.get();
    if (!track?.id) return data;
    const recent = [{ ...track }, ...data.recent.filter((item) => item?.id !== track.id)].slice(0, 100);
    return commit({ ...data, recent });
  },

  recordEvent(input: Omit<PlayEvent, 'playedAt'> & { playedAt?: number }): LibraryData {
    const data = libraryStore.get();
    const event: PlayEvent = {
      trackId: input.trackId,
      title: clip(input.title, 200),
      artist: clip(input.artist, 200),
      album: input.album ? clip(input.album, 200) : undefined,
      duration: Math.max(0, Math.round(input.duration || 0)),
      playedAt: input.playedAt || Date.now(),
      completed: Boolean(input.completed),
    };
    const events = [event, ...data.events].slice(0, 500);
    return commit({ ...data, events });
  },

  clearRecent(): LibraryData {
    const data = libraryStore.get();
    return commit({ ...data, recent: [] });
  },

  addSearchHistory(query: string): LibraryData {
    const value = clip(query, 120);
    if (!value) return libraryStore.get();
    const data = libraryStore.get();
    const searchHistory = [value, ...data.searchHistory.filter((item) => item.toLowerCase() !== value.toLowerCase())].slice(0, 25);
    return commit({ ...data, searchHistory });
  },

  removeSearchHistory(query: string): LibraryData {
    const value = clip(query, 120).toLowerCase();
    if (!value) return libraryStore.get();
    const data = libraryStore.get();
    return commit({
      ...data,
      searchHistory: data.searchHistory.filter((item) => item.toLowerCase() !== value),
    });
  },

  clearSearchHistory(): LibraryData {
    const data = libraryStore.get();
    return commit({ ...data, searchHistory: [] });
  },

  saveAlbum(album: Card): LibraryData {
    const data = libraryStore.get();
    if (data.savedAlbums.some((item) => item.id === album.id)) return data;
    return commit({ ...data, savedAlbums: [{ ...album, type: album.type === 'single' || album.type === 'ep' ? album.type : 'album' }, ...data.savedAlbums] });
  },

  removeAlbum(albumId: string): LibraryData {
    const data = libraryStore.get();
    return commit({ ...data, savedAlbums: data.savedAlbums.filter((item) => item.id !== albumId) });
  },

  saveArtist(artist: Card): LibraryData {
    const data = libraryStore.get();
    if (data.savedArtists.some((item) => item.id === artist.id)) return data;
    return commit({ ...data, savedArtists: [{ ...artist, type: 'artist', round: true }, ...data.savedArtists] });
  },

  removeArtist(artistId: string): LibraryData {
    const data = libraryStore.get();
    return commit({ ...data, savedArtists: data.savedArtists.filter((item) => item.id !== artistId) });
  },

  createPlaylist(name: string, description = '', ownerUid?: string): LocalPlaylist {
    const data = libraryStore.get();
    const now = Date.now();
    const playlist: LocalPlaylist = {
      id: newId('pl'),
      name: clip(name, 100) || 'New playlist',
      description: clip(description, 500),
      createdAt: now,
      updatedAt: now,
      tracks: [],
      ownerUid: ownerUid || undefined,
    };
    commit({ ...data, playlists: [playlist, ...data.playlists] });
    return playlist;
  },

  importPlaylist(
    name: string,
    tracks: Track[],
    remoteId: string,
    description = '',
    ownerUid?: string,
    entries?: Array<{
      track: Track;
      index?: number;
      beforeTrackId?: string;
      afterTrackId?: string;
    }>,
  ): LocalPlaylist {
    const data = libraryStore.get();
    const now = Date.now();
    const seen = new Set<string>();
    const unique = tracks.filter((track) => {
      if (!track?.id || seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    });
    const existing = data.playlists.find(
      (playlist) =>
        playlist.remoteId === remoteId &&
        (!ownerUid ? !playlist.ownerUid : !playlist.ownerUid || playlist.ownerUid === ownerUid),
    );
    if (existing) {
      const existingIds = new Set(existing.tracks.map((track) => track.id));
      const additions = unique.filter((track) => !existingIds.has(track.id));
      let mergedTracks = [...existing.tracks, ...additions];
      if (entries?.length) {
        // Retried songs are merged next to the original source neighbors
        // rather than appended, so the playlist keeps the source order.
        const entryById = new Map(entries.map((entry) => [entry.track.id, entry]));
        const ordered = additions
          .map((track, order) => ({ track, order, entry: entryById.get(track.id) }))
          .sort((a, b) => {
            const aIndex = Number.isFinite(a.entry?.index) ? Number(a.entry?.index) : a.order;
            const bIndex = Number.isFinite(b.entry?.index) ? Number(b.entry?.index) : b.order;
            return aIndex - bIndex;
          });
        mergedTracks = existing.tracks.filter((track) => track?.id);
        const insertedIds = new Set<string>();
        for (const addition of ordered) {
          const beforeIndex = addition.entry?.beforeTrackId
            ? mergedTracks.findIndex((track) => track.id === addition.entry?.beforeTrackId)
            : -1;
          if (beforeIndex >= 0) {
            mergedTracks.splice(beforeIndex, 0, addition.track);
            insertedIds.add(addition.track.id);
            continue;
          }
          let afterIndex = addition.entry?.afterTrackId
            ? mergedTracks.findIndex((track) => track.id === addition.entry?.afterTrackId)
            : -1;
          if (afterIndex >= 0) {
            while (afterIndex + 1 < mergedTracks.length && insertedIds.has(mergedTracks[afterIndex + 1].id)) {
              afterIndex++;
            }
            mergedTracks.splice(afterIndex + 1, 0, addition.track);
            insertedIds.add(addition.track.id);
            continue;
          }
          mergedTracks.push(addition.track);
          insertedIds.add(addition.track.id);
        }
      }
      const updated: LocalPlaylist = {
        ...existing,
        name: existing.name || clip(name, 100) || 'Imported playlist',
        description: existing.description || clip(description, 500),
        tracks: mergedTracks,
        cover: existing.cover || unique[0]?.thumbnail,
        updatedAt: now,
      };
      commit({
        ...data,
        playlists: data.playlists.map((playlist) => (playlist.id === existing.id ? updated : playlist)),
      });
      return updated;
    }
    const playlist: LocalPlaylist = {
      id: newId('pl'),
      name: clip(name, 100) || 'Imported playlist',
      description: clip(description, 500),
      createdAt: now,
      updatedAt: now,
      tracks: unique,
      cover: unique[0]?.thumbnail,
      remoteId,
      ownerUid: ownerUid || undefined,
    };
    commit({ ...data, playlists: [playlist, ...data.playlists] });
    return playlist;
  },

  /** Stamp legacy playlists (created before accounts were scoped) onto the
   *  first account that signs in on this device after the update. */
  adoptPlaylists(uid: string): LibraryData {
    const data = libraryStore.get();
    if (!uid || !data.playlists.some((playlist) => !playlist.ownerUid)) return data;
    return commit({
      ...data,
      playlists: data.playlists.map((playlist) =>
        playlist.ownerUid ? playlist : { ...playlist, ownerUid: uid },
      ),
    });
  },

  /** Apply an uploaded custom cover, or pass null to restore the automatic cover. */
  setPlaylistCover(
    id: string,
    fields: PlaylistCoverFields | null,
    updatedAt?: number,
  ): LocalPlaylist {
    const data = libraryStore.get();
    let output: LocalPlaylist | undefined;
    const playlists = data.playlists.map((playlist) => {
      if (playlist.id !== id) return playlist;
      const next: LocalPlaylist = {
        ...playlist,
        updatedAt: Math.max(Date.now(), Number(updatedAt) || 0, (playlist.updatedAt || 0) + 1),
      };
      delete next.customCover;
      delete next.customCoverPath;
      delete next.customCoverHash;
      delete next.customCoverType;
      delete next.customCoverUpdatedAt;
      if (fields && typeof fields.customCover === 'string' && fields.customCover.trim()) {
        next.customCover = clip(fields.customCover, 1600);
        next.customCoverPath = clip(fields.customCoverPath, 500) || undefined;
        next.customCoverHash = clip(fields.customCoverHash, 128) || undefined;
        next.customCoverType = clip(fields.customCoverType, 80) || undefined;
        next.customCoverUpdatedAt =
          Number.isFinite(Number(fields.customCoverUpdatedAt)) && Number(fields.customCoverUpdatedAt) > 0
            ? Number(fields.customCoverUpdatedAt)
            : next.updatedAt;
      }
      output = next;
      return next;
    });
    if (!output) throw new Error('Playlist not found.');
    commit({ ...data, playlists });
    return output;
  },

  /**
   * Merge local cloud-backed playlists into the on-device library. Only newer
   * remote records replace matching local rows, so an unsynced change made on
   * this device is not clobbered by an older cloud snapshot.
   */
  mergeCloudPlaylists(incoming: LocalPlaylist[]): LibraryData {
    const data = libraryStore.get();
    if (!Array.isArray(incoming) || !incoming.length) return data;
    const existingById = new Map(data.playlists.map((playlist) => [playlist.id, playlist]));
    const incomingById = new Map<string, LocalPlaylist>();
    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object') continue;
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const ownerUid = typeof raw.ownerUid === 'string' ? raw.ownerUid.trim() : '';
      if (!id || !ownerUid) continue;
      const tracks = Array.isArray(raw.tracks)
        ? (() => {
            const seen = new Set<string>();
            return raw.tracks.filter((track) => {
              if (!track?.id || seen.has(track.id)) return false;
              seen.add(track.id);
              return true;
            });
          })()
        : [];
      const createdAt = Number(raw.createdAt) || Date.now();
      const updatedAt = Number(raw.updatedAt) || createdAt;
      const remote: LocalPlaylist = {
        id,
        name: clip(raw.name, 100) || 'Imported playlist',
        description: clip(raw.description, 500),
        createdAt,
        updatedAt,
        tracks,
        ownerUid,
      };
      if (typeof raw.cover === 'string' && raw.cover.trim()) remote.cover = clip(raw.cover, 1600);
      if (typeof raw.remoteId === 'string' && raw.remoteId.trim()) remote.remoteId = clip(raw.remoteId, 120);
      if (typeof raw.customCover === 'string' && raw.customCover.trim()) {
        remote.customCover = clip(raw.customCover, 1600);
        if (typeof raw.customCoverPath === 'string' && raw.customCoverPath.trim()) {
          remote.customCoverPath = clip(raw.customCoverPath, 500);
        }
        if (typeof raw.customCoverHash === 'string' && raw.customCoverHash.trim()) {
          remote.customCoverHash = clip(raw.customCoverHash, 128);
        }
        if (typeof raw.customCoverType === 'string' && raw.customCoverType.trim()) {
          remote.customCoverType = clip(raw.customCoverType, 80);
        }
        remote.customCoverUpdatedAt = Number(raw.customCoverUpdatedAt) || updatedAt;
      }
      incomingById.set(id, remote);
    }
    if (!incomingById.size) return data;

    let changed = false;
    const additions: LocalPlaylist[] = [];
    const playlists = data.playlists.map((playlist) => {
      const remote = incomingById.get(playlist.id);
      if (!remote) return playlist;
      if (playlist.ownerUid && playlist.ownerUid !== remote.ownerUid) return playlist;
      if (remote.updatedAt > (Number(playlist.updatedAt) || 0)) {
        changed = true;
        return remote;
      }
      return playlist;
    });
    const knownIds = new Set(playlists.map((playlist) => playlist.id));
    for (const remote of incomingById.values()) {
      if (knownIds.has(remote.id)) continue;
      changed = true;
      knownIds.add(remote.id);
      additions.push(remote);
    }
    if (!changed) return data;
    additions.sort((a, b) => b.createdAt - a.createdAt);
    return commit({ ...data, playlists: [...additions, ...playlists] });
  },

  renamePlaylist(id: string, name: string, description?: string): LocalPlaylist {
    const data = libraryStore.get();
    let output: LocalPlaylist | undefined;
    const playlists = data.playlists.map((playlist) => {
      if (playlist.id !== id) return playlist;
      output = {
        ...playlist,
        name: clip(name, 100) || playlist.name,
        description: description === undefined ? playlist.description : clip(description, 500),
        updatedAt: Date.now(),
      };
      return output;
    });
    if (!output) throw new Error('Playlist not found.');
    commit({ ...data, playlists });
    return output;
  },

  deletePlaylist(id: string): LibraryData {
    const data = libraryStore.get();
    return commit({ ...data, playlists: data.playlists.filter((playlist) => playlist.id !== id) });
  },

  addToPlaylist(id: string, track: Track): LocalPlaylist {
    const data = libraryStore.get();
    let output: LocalPlaylist | undefined;
    const playlists = data.playlists.map((playlist) => {
      if (playlist.id !== id) return playlist;
      if (playlist.tracks.some((item) => item.id === track.id)) {
        output = playlist;
        return playlist;
      }
      output = {
        ...playlist,
        cover: playlist.cover || track.thumbnail,
        tracks: [...playlist.tracks, { ...track }],
        updatedAt: Date.now(),
      };
      return output;
    });
    if (!output) throw new Error('Playlist not found.');
    commit({ ...data, playlists });
    return output;
  },

  removeFromPlaylist(id: string, trackId: string): LocalPlaylist {
    const data = libraryStore.get();
    let output: LocalPlaylist | undefined;
    const playlists = data.playlists.map((playlist) => {
      if (playlist.id !== id) return playlist;
      output = {
        ...playlist,
        tracks: playlist.tracks.filter((track) => track.id !== trackId),
        updatedAt: Date.now(),
      };
      return output;
    });
    if (!output) throw new Error('Playlist not found.');
    commit({ ...data, playlists });
    return output;
  },

  reorderPlaylist(id: string, from: number, to: number): LocalPlaylist {
    const data = libraryStore.get();
    let output: LocalPlaylist | undefined;
    const playlists = data.playlists.map((playlist) => {
      if (playlist.id !== id) return playlist;
      const tracks = [...playlist.tracks];
      if (from < 0 || from >= tracks.length || to < 0 || to >= tracks.length) return playlist;
      const [moved] = tracks.splice(from, 1);
      tracks.splice(to, 0, moved);
      output = { ...playlist, tracks, updatedAt: Date.now() };
      return output;
    });
    if (!output) throw new Error('Playlist not found.');
    commit({ ...data, playlists });
    return output;
  },

  getDownloads(): DownloadItem[] {
    return libraryStore.get().downloads;
  },

  removeDownload(id: string, deleteFile = true): DownloadItem[] {
    const data = libraryStore.get();
    const target = data.downloads.find((item) => item.id === id);
    if (deleteFile && target?.path) {
      try {
        fs.rmSync(target.path, { force: true });
      } catch {
        // A file locked by the audio engine is removed on the next attempt.
      }
    }
    const downloads = data.downloads.filter((item) => item.id !== id);
    commit({ ...data, downloads });
    return downloads;
  },

  clearDownloads(deleteFiles = true): DownloadItem[] {
    const data = libraryStore.get();
    if (deleteFiles) {
      for (const item of data.downloads) {
        if (!item.path) continue;
        try {
          fs.rmSync(item.path, { force: true });
        } catch {
          // ignore locked files
        }
      }
    }
    commit({ ...data, downloads: [] });
    return [];
  },
};
