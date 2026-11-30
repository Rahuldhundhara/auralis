import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Link2,
  LogIn,
  Plus,
  CirclePlay,
} from 'lucide-react';
import type { Card } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useUiStore, type DialogState } from '../stores/ui';
import { toast } from '../stores/ui';
import { useUiStore as useUi } from '../stores/ui';
import { EQ_PRESETS, applyPreset } from '../lib/eqPresets';
import { Artwork, Button, IconButton, Modal, Range, Spinner } from './primitives';
import { SearchField } from './SearchField';

function CreatePlaylistDialog({ track, onClose }: { track?: import('@shared/types').Track; onClose: () => void }) {
  const createPlaylist = useAppStore((state) => state.createPlaylist);
  const addToPlaylist = useAppStore((state) => state.addToPlaylist);
  const navigate = useNavStore((state) => state.navigate);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const playlist = await createPlaylist(name.trim(), description.trim());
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
  const playlists = useAppStore((state) => state.library.playlists);
  const addToPlaylist = useAppStore((state) => state.addToPlaylist);
  const openDialog = useUiStore((state) => state.openDialog);
  const [busyId, setBusyId] = useState<string | null>(null);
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
                  await addToPlaylist(playlist.id, track);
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

function CookieDialog({ onClose }: { onClose: () => void }) {
  const setCookies = useAppStore((state) => state.setCookies);
  const login = useAppStore((state) => state.login);
  const session = useAppStore((state) => state.session);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title="YouTube Music account"
      subtitle="Sign in with the Google window, or paste cookies from your browser."
      width={580}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!value.trim() || busy}
            icon={busy ? <Spinner size={16} /> : <Check size={16} />}
            onClick={async () => {
              setBusy(true);
              try {
                await setCookies(value);
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            Save cookies
          </Button>
        </>
      }
    >
      <div className="cookie-dialog">
        <div className="signin-box">
          <div className="signin-icon">
            <CirclePlay size={26} />
          </div>
          <div>
            <strong>{session.hasCookies ? 'A session is already connected' : 'Sign in with Google'}</strong>
            <p>A dedicated sign-in window opens. Auralis only keeps the YouTube cookies needed for your library.</p>
          </div>
          <Button
            variant="primary"
            icon={busy ? <Spinner size={16} /> : <LogIn size={16} />}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const next = await login();
                if (next.hasCookies) onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {session.hasCookies ? 'Reconnect' : 'Sign in'}
          </Button>
        </div>
        <details className="advanced-cookies">
          <summary>Advanced: paste cookies manually</summary>
          <p>
            Export cookies from a signed-in music.youtube.com tab as a Netscape cookies.txt file, then paste its text or a
            `name=value; name=value` string.
          </p>
          <textarea
            rows={6}
            value={value}
            spellCheck={false}
            onChange={(event) => setValue(event.target.value)}
            placeholder="# Netscape HTTP Cookie File… or SID=…; HSID=…; SSID=…; SAPISID=…"
          />
        </details>
      </div>
    </Modal>
  );
}

function YouTubePlaylistDialog({ track, onClose }: { track: import('@shared/types').Track; onClose: () => void }) {
  const session = useAppStore((state) => state.session);
  const login = useAppStore((state) => state.login);
  const [playlists, setPlaylists] = useState<Card[]>([]);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [addition, setAddition] = useState<string | null>(null);

  useEffect(() => {
    if (!session.hasCookies) return;
    let cancelled = false;
    setLoading(true);
    window.auralis.yt
      .library()
      .then((page) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const cards: Card[] = [];
        for (const shelf of page.shelves) {
          for (const item of shelf.items) {
            if (item.type !== 'playlist') continue;
            const id = item.browseId || item.id;
            if (!id || !id.startsWith('VL') || seen.has(id)) continue;
            seen.add(id);
            cards.push(item);
          }
        }
        setPlaylists(cards);
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [session.hasCookies]);

  const addTo = async (playlistId: string) => {
    setAddition(playlistId);
    try {
      await window.auralis.yt.addToYTPlaylist(playlistId.replace(/^VL/, ''), track.id);
      toast('Added to your YouTube Music playlist.', 'success');
      onClose();
    } catch (error: any) {
      toast(`Could not add the song: ${error?.message || error}`, 'error');
    } finally {
      setAddition(null);
    }
  };

  const createAndAdd = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const playlistId = await window.auralis.yt.createYTPlaylist(title.trim());
      await window.auralis.yt.addToYTPlaylist(playlistId.replace(/^VL/, ''), track.id);
      toast(`Created “${title.trim()}” on YouTube Music.`, 'success');
      onClose();
    } catch (error: any) {
      toast(`Could not create the playlist: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!session.hasCookies) {
    return (
      <Modal
        open
        onClose={onClose}
        title="YouTube Music playlist"
        subtitle="Sign in to save this song to your YouTube Music library."
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Not now
            </Button>
            <Button
              variant="primary"
              icon={<LogIn size={16} />}
              onClick={async () => {
                const next = await login();
                if (next.hasCookies) onClose();
              }}
            >
              Sign in
            </Button>
          </>
        }
      >
        <p className="dialog-hint">
          Auralis uses your own Google session. You can also save the song to a local playlist without signing in.
        </p>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title="Add to YouTube Music" subtitle={`“${track.title}”`} width={560}>
      <div className="yt-playlist-dialog">
        <div className="yt-create-row">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="New playlist name"
            maxLength={100}
            onKeyDown={(event) => event.key === 'Enter' && void createAndAdd()}
          />
          <Button variant="primary" size="sm" disabled={!title.trim() || busy} icon={busy ? <Spinner size={15} /> : <Plus size={15} />} onClick={() => void createAndAdd()}>
            Create
          </Button>
        </div>
        {loading ? (
          <div className="picker-loading">
            <Spinner size={18} /> Loading your playlists…
          </div>
        ) : (
          <div className="playlist-picker">
            {playlists.map((playlist) => (
              <button
                type="button"
                key={playlist.id}
                className="playlist-picker-row"
                disabled={addition === playlist.id}
                onClick={() => void addTo(playlist.browseId || playlist.id)}
              >
                <Artwork src={playlist.thumbnail} alt={playlist.title} className="picker-art" />
                <span className="picker-text">
                  <span className="picker-name">{playlist.title}</span>
                  <span className="picker-meta">{playlist.subtitle || 'YouTube Music playlist'}</span>
                </span>
                {addition === playlist.id ? <Spinner size={16} /> : null}
              </button>
            ))}
            {!playlists.length ? <p className="dialog-hint">No YouTube playlists found. Create one above.</p> : null}
          </div>
        )}
      </div>
    </Modal>
  );
}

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
    case 'cookie':
      return <CookieDialog onClose={onClose} />;
    case 'yt-playlist':
      return <YouTubePlaylistDialog track={dialog.track} onClose={onClose} />;
    case 'eq':
      return <EqualizerDialog onClose={onClose} />;
    default:
      return null;
  }
}

function ImportPlaylistDialog({ onClose }: { onClose: () => void }) {
  const importPlaylist = useAppStore((state) => state.importPlaylist);
  const navigate = useNavStore((state) => state.navigate);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const submit = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await importPlaylist(url.trim());
      toast(`Imported ${result.imported} songs${result.skipped ? `, skipped ${result.skipped} duplicates` : ''}.`, 'success');
      navigate({ page: 'local', id: result.playlist.id });
      onClose();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Import a playlist"
      subtitle="Copy a YouTube or YouTube Music playlist into your local library. Your source playlist is never changed."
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
          <span>Playlist link or ID</span>
          <input
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && void submit()}
            placeholder="https://music.youtube.com/playlist?list=..."
            spellCheck={false}
          />
        </label>
        <p className="dialog-hint">
          Auralis reads every page of the public playlist and saves a local copy with the original order. Private playlists use your signed-in session. Spotify, Apple Music and other services are not supported by this importer.
        </p>
        {error ? <p className="form-error">{error}</p> : null}
      </div>
    </Modal>
  );
}

function EqualizerDialog({ onClose }: { onClose: () => void }) {
  const settings = useAppStore((state) => state.settings);
  const update = useAppStore((state) => state.updateSettings);
  const eq = settings.eq;
  const setBand = (index: number, value: number) => {
    const bands = [...eq.bands];
    bands[index] = value;
    void update({ eq: { ...eq, bands } });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Equalizer"
      subtitle="Real-time DSP: 10 peaking bands, an 80 Hz bass shelf and automatic headroom."
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => void update({ eq: { ...eq, enabled: !eq.enabled } })}
          >
            {eq.enabled ? 'Disable EQ' : 'Enable EQ'}
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className={`eq-panel ${eq.enabled ? '' : 'is-disabled'}`}>
        <div className="eq-presets" role="group" aria-label="Equalizer presets">
          {EQ_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="eq-preset"
              onClick={() => void update({ eq: applyPreset(eq, preset) })}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="eq-head">
          <span>Bass boost · 80 Hz shelf</span>
          <span className="eq-value">{eq.bassBoost > 0 ? '+' : ''}{(eq.bassBoost || 0).toFixed(1)} dB</span>
        </div>
        <Range
          min={-12}
          max={12}
          step={0.5}
          value={eq.bassBoost || 0}
          onValueChange={(value) => void update({ eq: { ...eq, bassBoost: value } })}
          aria-label="Bass boost"
        />
        <div className="eq-head">
          <span>Preamp</span>
          <span className="eq-value">{eq.preamp > 0 ? '+' : ''}{eq.preamp.toFixed(1)} dB</span>
        </div>
        <Range
          min={-12}
          max={12}
          step={0.5}
          value={eq.preamp}
          onValueChange={(value) => void update({ eq: { ...eq, preamp: value } })}
          aria-label="Preamp"
        />
        <div className="eq-bands">
          {[31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map((frequency, index) => (
            <div className="eq-band" key={frequency}>
              <span className="eq-frequency">{frequency >= 1000 ? `${frequency / 1000}k` : frequency}</span>
              <Range
                className="eq-range"
                min={-12}
                max={12}
                step={0.5}
                value={eq.bands[index] || 0}
                onValueChange={(value) => setBand(index, value)}
                aria-label={`${frequency} Hz`}
              />
              <span className="eq-value">
                {eq.bands[index] > 0 ? '+' : ''}
                {(eq.bands[index] || 0).toFixed(1)}
              </span>
            </div>
          ))}
        </div>
        <div className="eq-footer">
          <span>31 Hz – 16 kHz · ±12 dB · limiter active</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              void update({
                eq: { ...eq, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, bassBoost: 0 },
              })
            }
          >
            Flatten
          </Button>
        </div>
      </div>
    </Modal>
  );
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
