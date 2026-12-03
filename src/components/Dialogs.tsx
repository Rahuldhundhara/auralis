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
  UserRound,
  CirclePlay,
} from 'lucide-react';
import type { Card, RecognizeResult } from '@shared/types';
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

function RenamePlaylistDialog({ playlist, onClose }: { playlist: import('@shared/types').LocalPlaylist; onClose: () => void }) {
  const renamePlaylist = useAppStore((state) => state.renamePlaylist);
  const [name, setName] = useState(playlist.name);
  const [description, setDescription] = useState(playlist.description || '');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title="Edit playlist"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!name.trim() || busy}
            icon={busy ? <Spinner size={16} /> : undefined}
            onClick={async () => {
              setBusy(true);
              try {
                await renamePlaylist(playlist.id, name, description);
                toast('Playlist updated.', 'success');
                onClose();
              } catch (error: any) {
                toast(`Could not update the playlist: ${error?.message || error}`, 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="form-stack">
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
