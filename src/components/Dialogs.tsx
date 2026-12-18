import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  CheckCircle2,
  FileAudio,
  Link2,
  Loader2,
  LogIn,
  Mic,
  MicOff,
  Music2,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserRound,
  CirclePlay,
} from 'lucide-react';
import type { Card, LocalPlaylist, RecognizeResult } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useCloudStore } from '../stores/cloud';
import { useUiStore, type DialogState } from '../stores/ui';
import { toast } from '../stores/ui';
import { useUiStore as useUi } from '../stores/ui';
import { isAndroidShell } from '../lib/platform';
import { Artwork, Button, IconButton, Modal, Spinner } from './primitives';
import { SearchField } from './SearchField';

function CreatePlaylistDialog({ track, onClose }: { track?: import('@shared/types').Track; onClose: () => void }) {
  const createPlaylist = useAppStore((state) => state.createPlaylist);
  const addToPlaylist = useAppStore((state) => state.addToPlaylist);
  const navigate = useNavStore((state) => state.navigate);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [cover, setCover] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const playlist = await createPlaylist(name.trim(), description.trim(), cover.trim() || undefined);
      if (track) await addToPlaylist(playlist.id, track);
      toast(track ? `Created “${playlist.name}” and added the song.` : `Created “${playlist.name}”.`, 'success');
      navigate({ page: 'local', id: playlist.id });
      onClose();
    } catch (error: any) {
      toast(`Could not create the playlist: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="New playlist"
      subtitle={track ? `“${track.title}” will be added automatically.` : 'Give your playlist a name and an optional description.'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={!name.trim() || busy} icon={busy ? <Spinner size={16} /> : <Plus size={16} />}>
            {track ? 'Create and add' : 'Create playlist'}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} placeholder="Late night drive" onKeyDown={(event) => event.key === 'Enter' && void submit()} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea value={description} maxLength={500} rows={3} onChange={(event) => setDescription(event.target.value)} placeholder="What is this playlist for?" />
        </label>
        <label className="field">
          <span>Cover image URL (optional)</span>
          <input value={cover} onChange={(event) => setCover(event.target.value)} placeholder="https://…" />
        </label>
      </div>
    </Modal>
  );
}

const normalizeTitle = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f]+/g, ' ').trim();

function ImportPlaylistDialog({ onClose }: { onClose: () => void }) {
  const importPlaylist = useAppStore((state) => state.importPlaylist);
  const navigate = useNavStore((state) => state.navigate);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');

  const submit = async () => {
    const link = url.trim();
    if (!link || busy) return;
    setBusy(true);
    setProgress('Reading playlist link…');
    try {
      const info = await window.auralis.playlistImport.fromUrl(link);
      const tracks: import('@shared/types').Track[] = [];
      const seen = new Set<string>();
      const total = info.tracks.length;
      for (let offset = 0; offset < total; offset += 4) {
        const batch = info.tracks.slice(offset, offset + 4);
        const matches = await Promise.all(
          batch.map(async (entry) => {
            try {
              const query = `${entry.title} ${entry.artist}`.trim();
              const result = await window.auralis.yt.search(query, 'songs');
              const wanted = normalizeTitle(entry.title);
              return (
                result.songs.find((track) => normalizeTitle(track.title).includes(wanted) || wanted.includes(normalizeTitle(track.title))) ||
                result.songs[0]
              );
            } catch {
              return undefined;
            }
          }),
        );
        for (const track of matches) {
          if (track && !seen.has(track.id)) {
            seen.add(track.id);
            tracks.push(track);
          }
        }
        setProgress(`Matching songs… ${Math.min(offset + batch.length, total)}/${total}`);
      }
      if (!tracks.length) throw new Error('No matching songs were found on YouTube Music.');
      setProgress('Saving playlist…');
      const playlist = await importPlaylist(
        info.name || 'Imported playlist',
        tracks,
        info.description,
        `${info.source}:${link}`,
      );
      const skipped = total - tracks.length;
      toast(
        skipped > 0
          ? `Imported ${tracks.length} songs. ${skipped} could not be matched.`
          : `Imported ${tracks.length} songs into “${playlist.name}”.`,
        skipped > 0 ? 'info' : 'success',
      );
      navigate({ page: 'local', id: playlist.id });
      onClose();
    } catch (error: any) {
      toast(`Could not import that playlist: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Import a playlist"
      subtitle="Paste a public Spotify or JioSaavn playlist link. Songs are matched on YouTube Music so they play inside Auralis."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            disabled={!url.trim() || busy}
            icon={busy ? <Spinner size={16} /> : <Link2 size={16} />}
          >
            {busy ? 'Importing…' : 'Import playlist'}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Playlist link</span>
          <input
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://open.spotify.com/playlist/…"
            onKeyDown={(event) => event.key === 'Enter' && void submit()}
          />
        </label>
        {progress ? <p className="dialog-hint">{progress}</p> : null}
        <p className="dialog-hint">Large playlists can take a minute — each song is looked up before it is added.</p>
      </div>
    </Modal>
  );
}

const COVER_SIZE = 512;

/**
 * Center-crops the picked image into a compact square JPEG data URL. This
 * keeps covers sharp in the UI while staying well under Firestore's 1 MiB
 * document limit, even after the data URL overhead.
 */
async function squareCoverFromFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not read that image.'));
      image.src = objectUrl;
    });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (!side) throw new Error('Could not read that image.');
    const canvas = document.createElement('canvas');
    canvas.width = COVER_SIZE;
    canvas.height = COVER_SIZE;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image editing is not available.');
    // A dark matte keeps transparent PNGs looking intentional.
    context.fillStyle = '#0b0f12';
    context.fillRect(0, 0, COVER_SIZE, COVER_SIZE);
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      COVER_SIZE,
      COVER_SIZE,
    );
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function RenamePlaylistDialog({ playlist, onClose }: { playlist: LocalPlaylist; onClose: () => void }) {
  const updatePlaylist = useAppStore((state) => state.updatePlaylist);
  const [name, setName] = useState(playlist.name);
  const [description, setDescription] = useState(playlist.description || '');
  const [cover, setCover] = useState(playlist.cover || '');
  const [busy, setBusy] = useState(false);
  const [processing, setProcessing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fallbackCover = playlist.tracks.find((track) => track.thumbnail)?.thumbnail;
  const preview = cover.trim() || fallbackCover;
  const initialCover = (playlist.cover || '').trim();

  const pickCover = async (file: File | undefined) => {
    if (!file) return;
    const resetInput = () => {
      if (fileInput.current) fileInput.current.value = '';
    };
    if (file.type && !file.type.startsWith('image/')) {
      toast('Choose an image file (PNG, JPG or WebP).', 'error');
      resetInput();
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast('That image is too large. Pick one under 20 MB.', 'error');
      resetInput();
      return;
    }
    setProcessing(true);
    try {
      setCover(await squareCoverFromFile(file));
    } catch (error: any) {
      toast(`Could not use that image: ${error?.message || error}`, 'error');
    } finally {
      setProcessing(false);
      resetInput();
    }
  };

  const save = async () => {
    if (!name.trim() || busy || processing) return;
    setBusy(true);
    try {
      const trimmedCover = cover.trim();
      await updatePlaylist(playlist.id, {
        name: name.trim(),
        description: description.trim(),
        ...(trimmedCover !== initialCover ? { cover: trimmedCover } : {}),
      });
      toast('Playlist updated.', 'success');
      onClose();
    } catch (error: any) {
      toast(`Could not update the playlist: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit playlist"
      subtitle="Change the name, description or cover image."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!name.trim() || busy || processing}
            icon={busy ? <Spinner size={16} /> : undefined}
            onClick={() => void save()}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <div className="playlist-cover-editor">
          <div className="playlist-cover-preview">
            <Artwork src={preview} alt={playlist.name} className="playlist-cover-preview-art" />
            <span className="playlist-cover-preview-tag">
              {cover.trim() ? 'Custom cover' : fallbackCover ? 'Automatic' : 'No cover yet'}
            </span>
          </div>
          <div className="playlist-cover-fields">
            <span className="playlist-cover-label">Cover image</span>
            <div className="playlist-cover-actions">
              <Button
                variant="outline"
                size="sm"
                icon={processing ? <Spinner size={14} /> : <Upload size={15} />}
                disabled={processing}
                onClick={() => fileInput.current?.click()}
              >
                {processing ? 'Preparing…' : 'Upload image'}
              </Button>
              {cover.trim() ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 size={15} />}
                  disabled={processing}
                  onClick={() => setCover('')}
                >
                  Remove
                </Button>
              ) : null}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => void pickCover(event.target.files?.[0])}
            />
            <label className="field">
              <span>Or paste an image URL</span>
              <input
                value={cover.startsWith('data:') ? '' : cover}
                maxLength={2048}
                placeholder={cover.startsWith('data:') ? 'Uploaded image selected' : 'https://…'}
                onChange={(event) => setCover(event.target.value)}
              />
            </label>
            <p className="playlist-cover-hint">
              Uploads are cropped square and compressed. Remove resets to the automatic cover from your songs.
            </p>
          </div>
        </div>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea value={description} maxLength={500} rows={3} onChange={(event) => setDescription(event.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

function AddToPlaylistDialog({ track, onClose }: { track: import('@shared/types').Track; onClose: () => void }) {
  const localPlaylists = useAppStore((state) => state.library.playlists);
  const cloudPlaylists = useCloudStore((state) => state.playlists);
  const cloudUid = useCloudStore((state) => state.uid);
  const cloudAdd = useCloudStore((state) => state.addToPlaylist);
  const addToPlaylist = useAppStore((state) => state.addToPlaylist);
  const openDialog = useUiStore((state) => state.openDialog);
  const [busyId, setBusyId] = useState<string | null>(null);
  const playlists = useMemo(
    () =>
      cloudUid
        ? cloudPlaylists.map((playlist) => ({
            id: playlist.id,
            name: playlist.name,
            cover: playlist.cover,
            tracks: playlist.songs,
          }))
        : localPlaylists,
    [cloudUid, cloudPlaylists, localPlaylists],
  );
  return (
    <Modal open onClose={onClose} title="Add to playlist" subtitle={`“${track.title}”`}>
      <div className="playlist-picker">
        <button
          type="button"
          className="playlist-picker-new"
          onClick={() => openDialog({ type: 'create-playlist', track })}
        >
          <span className="picker-new-icon">
            <Plus size={18} />
          </span>
          <span>New playlist</span>
        </button>
        {playlists.map((playlist) => {
          const contains = playlist.tracks.some((item) => item.id === track.id);
          return (
            <button
              type="button"
              key={playlist.id}
              className="playlist-picker-row"
              disabled={contains || busyId === playlist.id}
              onClick={async () => {
                setBusyId(playlist.id);
                try {
                  if (cloudUid) await cloudAdd(playlist.id, track);
                  else await addToPlaylist(playlist.id, track);
                  toast(`Added to “${playlist.name}”.`, 'success');
                  onClose();
                } catch (error: any) {
                  toast(`Could not add the song: ${error?.message || error}`, 'error');
                } finally {
                  setBusyId(null);
                }
              }}
            >
              <Artwork src={playlist.cover || playlist.tracks[0]?.thumbnail} alt={playlist.name} className="picker-art" />
              <span className="picker-text">
                <span className="picker-name">{playlist.name}</span>
                <span className="picker-meta">{playlist.tracks.length} songs</span>
              </span>
              {busyId === playlist.id ? <Spinner size={16} /> : contains ? <Check size={17} className="check-icon" /> : null}
            </button>
          );
        })}
        {!playlists.length ? <p className="dialog-hint">You have no playlists yet. Create one to start collecting songs.</p> : null}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Host                                                                */
/* ------------------------------------------------------------------ */

function DialogContent({ dialog, onClose }: { dialog: DialogState; onClose: () => void }) {
  switch (dialog.type) {
    case 'create-playlist':
      return <CreatePlaylistDialog track={dialog.track} onClose={onClose} />;
    case 'import-playlist':
      return <ImportPlaylistDialog onClose={onClose} />;
    case 'rename-playlist':
      return <RenamePlaylistDialog playlist={dialog.playlist} onClose={onClose} />;
    case 'add-to-playlist':
      return <AddToPlaylistDialog track={dialog.track} onClose={onClose} />;
    case 'confirm':
      return <ConfirmDialog dialog={dialog} onClose={onClose} />;
    case 'eq':
      return (
        <Modal open onClose={onClose} title="Equalizer" subtitle="Fine-tune your sound in Settings → Playback.">
          <p className="dialog-hint">The equalizer lives with the rest of your playback settings.</p>
        </Modal>
      );
    default:
      return null;
  }
}

function ConfirmDialog({ dialog, onClose }: { dialog: Extract<DialogState, { type: 'confirm' }>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={dialog.title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={dialog.danger ? 'danger' : 'primary'}
            disabled={busy}
            icon={busy ? <Spinner size={16} /> : undefined}
            onClick={async () => {
              setBusy(true);
              try {
                await dialog.onConfirm();
                onClose();
              } catch (error: any) {
                toast(error?.message || 'Action failed.', 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            {dialog.confirmLabel || 'Confirm'}
          </Button>
        </>
      }
    >
      <p className="confirm-message">{dialog.message}</p>
    </Modal>
  );
}

export function DialogHost() {
  const dialog = useUiStore((state) => state.dialog);
  const closeDialog = useUiStore((state) => state.closeDialog);
  if (!dialog) return null;
  return <DialogContent key={dialog.type === 'confirm' ? dialog.title : dialog.type} dialog={dialog} onClose={closeDialog} />;
}
