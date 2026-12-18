import { useRef, useState } from 'react';
import { Loader2, Pencil } from 'lucide-react';
import type { PlaylistCoverFields } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useCloudStore } from '../stores/cloud';
import { toast } from '../stores/ui';
import {
  cleanupUnusedPlaylistCover,
  uploadPlaylistCover,
  validatePlaylistCoverFile,
} from '../lib/playlistCoverStorage';

const activeUploads = new Set<string>();

function coverFields(playlist?: PlaylistCoverFields | null): PlaylistCoverFields {
  return {
    customCover: playlist?.customCover,
    customCoverPath: playlist?.customCoverPath,
    customCoverHash: playlist?.customCoverHash,
    customCoverType: playlist?.customCoverType,
    customCoverUpdatedAt: playlist?.customCoverUpdatedAt,
  };
}

function applyCoverFields<T extends PlaylistCoverFields>(playlist: T, fields: PlaylistCoverFields): T {
  const next: T = { ...playlist };
  delete next.customCover;
  delete next.customCoverPath;
  delete next.customCoverHash;
  delete next.customCoverType;
  delete next.customCoverUpdatedAt;
  if (fields.customCover) {
    next.customCover = fields.customCover;
    if (fields.customCoverPath) next.customCoverPath = fields.customCoverPath;
    if (fields.customCoverHash) next.customCoverHash = fields.customCoverHash;
    if (fields.customCoverType) next.customCoverType = fields.customCoverType;
    next.customCoverUpdatedAt = fields.customCoverUpdatedAt;
  }
  return next;
}

function updateStoredCover(kind: 'local' | 'cloud', playlistId: string, fields: PlaylistCoverFields): void {
  if (kind === 'local') {
    useAppStore.setState((state) => ({
      library: {
        ...state.library,
        playlists: state.library.playlists.map((playlist) =>
          playlist.id === playlistId ? applyCoverFields(playlist, fields) : playlist,
        ),
      },
    }));
  } else {
    useCloudStore.setState((state) => ({
      playlists: state.playlists.map((playlist) =>
        playlist.id === playlistId ? applyCoverFields(playlist, fields) : playlist,
      ),
    }));
  }
}

function getStoredCover(kind: 'local' | 'cloud', playlistId: string): PlaylistCoverFields | undefined {
  if (kind === 'local') {
    return useAppStore.getState().library.playlists.find((playlist) => playlist.id === playlistId);
  }
  return useCloudStore.getState().playlists.find((playlist) => playlist.id === playlistId);
}

/**
 * Shows the chosen image immediately, uploads it to Firebase Storage, and only
 * then persists/syncs the resulting reference. On any error the previous cover
 * is restored and the error is surfaced to the caller.
 */
export async function applyPlaylistCoverFile(
  kind: 'local' | 'cloud',
  playlistId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  const validation = validatePlaylistCoverFile(file);
  if (validation) throw new Error(validation);
  const uid = useCloudStore.getState().uid;
  if (!uid) throw new Error('Sign in before uploading a playlist cover.');
  const existing = getStoredCover(kind, playlistId);
  if (!existing) throw new Error('Playlist not found.');

  const key = `${kind}:${playlistId}`;
  if (activeUploads.has(key)) throw new Error('A cover upload is already in progress for this playlist.');
  activeUploads.add(key);

  const previousFields = coverFields(existing);
  const previewUrl = URL.createObjectURL(file);
  let uploadedPath: string | undefined;
  try {
    // Optimistic preview everywhere this playlist artwork is rendered.
    updateStoredCover(kind, playlistId, { ...previousFields, customCover: previewUrl });
    const uploaded = await uploadPlaylistCover(uid, file, onProgress);
    uploadedPath = uploaded.customCoverPath;
    await useAppStore.getState().setPlaylistCover(playlistId, uploaded, kind);
    toast('Playlist cover updated.', 'success');
  } catch (error) {
    const current = getStoredCover(kind, playlistId);
    if (current?.customCover === previewUrl) {
      updateStoredCover(kind, playlistId, previousFields);
    }
    if (uploadedPath) {
      await cleanupUnusedPlaylistCover(uid, uploadedPath).catch(() => {});
    }
    throw error instanceof Error ? error : new Error('Could not update the playlist cover. Please try again.');
  } finally {
    activeUploads.delete(key);
    URL.revokeObjectURL(previewUrl);
  }
}

export function PlaylistCoverEditButton({
  playlistId,
  name,
  kind = 'local',
  className = '',
}: {
  playlistId: string;
  name: string;
  kind?: 'local' | 'cloud';
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);

  const handleFile = async (file?: File | null) => {
    if (!file || busy) return;
    setBusy(true);
    setProgress(0);
    try {
      await applyPlaylistCoverFile(kind, playlistId, file, setProgress);
    } catch (error: any) {
      toast(error?.message || 'Could not update the playlist cover. Please try again.', 'error');
    } finally {
      setBusy(false);
      setProgress(0);
    }
  };

  const title = busy
    ? progress > 0 && progress < 100
      ? `Uploading cover… ${progress}%`
      : 'Updating cover…'
    : `Change cover for ${name}`;

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        className="playlist-cover-file-input"
        aria-label={`Choose a new cover for ${name}`}
        tabIndex={-1}
        disabled={busy}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void handleFile(file);
        }}
      />
      <button
        type="button"
        className={`playlist-cover-edit ${busy ? 'is-busy' : ''} ${className}`.trim()}
        aria-label={`Change cover for ${name}`}
        title={title}
        disabled={busy}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          inputRef.current?.click();
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {busy ? <Loader2 size={13} className="playlist-cover-spinner" /> : <Pencil size={12} />}
      </button>
    </>
  );
}
