import { useEffect, useState } from 'react';
import {
  AudioLines,
  Check,
  Link2,
  LogIn,
  Plus,
  UserRound,
  CirclePlay,
  Disc3,
  Download,
  Sparkles,
} from 'lucide-react';
import type { Card } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';
import { useUpdateStore } from '../stores/update';
import { useNavStore } from '../stores/nav';
import { useUiStore, type DialogState } from '../stores/ui';
import { toast } from '../stores/ui';
import { useUiStore as useUi } from '../stores/ui';
import { IMPORT_SOURCES, importPlaylistFromSource, type ImportSource } from '../lib/playlistImport';
import { Artwork, Button, IconButton, Modal, Spinner } from './primitives';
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
      className="create-playlist-modal"
      title="New playlist"
      subtitle={track ? `“${track.title}” will be added automatically.` : 'Give your playlist a name and an optional description.'}
      footer={
        <>
          <Button
            variant="outline"
            icon={<Link2 size={16} />}
            onClick={() => useUiStore.getState().openDialog({ type: 'import-playlist' })}
          >
            Import playlist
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

function ImportPlaylistDialog({ onClose }: { onClose: () => void }) {
  const [source, setSource] = useState<ImportSource | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const current = IMPORT_SOURCES.find((entry) => entry.id === source);

  const chooseSource = (next: ImportSource) => {
    setSource(next);
    setUrl('');
    setMessage('');
  };

  const submit = async () => {
    if (!source || !url.trim() || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await importPlaylistFromSource(source, url.trim(), setMessage);
      onClose();
    } catch (error: any) {
      toast(`Could not import the playlist: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const sourceIcon = (id: ImportSource) =>
    id === 'spotify' ? <Disc3 size={18} /> : id === 'youtube' ? <CirclePlay size={18} /> : <AudioLines size={18} />;

  return (
    <Modal
      open
      onClose={onClose}
      title="Import a playlist"
      subtitle={source ? current?.hint : 'Choose where your playlist lives. Songs are matched on YouTube Music so they play inside Auralis.'}
      footer={
        source ? (
          <>
            <Button variant="ghost" onClick={() => { setSource(null); setUrl(''); setMessage(''); }} disabled={busy}>
              Back
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={!url.trim() || busy} icon={busy ? <Spinner size={16} /> : <Link2 size={16} />}>
              {busy ? 'Importing…' : 'Import'}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        )
      }
    >
      {source ? (
        <div className="form-stack">
          <label className="field">
            <span>{current?.label} playlist link</span>
            <input
              autoFocus
              spellCheck={false}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={current?.placeholder}
              onKeyDown={(event) => event.key === 'Enter' && void submit()}
            />
          </label>
          <p className="dialog-hint">{message || 'Public playlists only. Songs are matched to YouTube Music before saving.'}</p>
        </div>
      ) : (
        <div className="playlist-picker">
          {IMPORT_SOURCES.map((entry) => (
            <button type="button" key={entry.id} className="playlist-picker-row" onClick={() => chooseSource(entry.id)}>
              <span className="picker-new-icon">{sourceIcon(entry.id)}</span>
              <span className="picker-text">
                <span className="picker-name">{entry.label}</span>
                <span className="picker-meta">{entry.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

function EditProfileDialog({ onClose }: { onClose: () => void }) {
  const user = useAuthStore((state) => state.user);
  const updateProfile = useAuthStore((state) => state.updateProfile);
  const [name, setName] = useState(user?.name || '');
  const [photoUrl, setPhotoUrl] = useState(user?.photoUrl || '');
  const [dateOfBirth, setDateOfBirth] = useState(user?.dateOfBirth || '');
  const [gender, setGender] = useState(user?.gender || '');
  const [busy, setBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoDraft, setPhotoDraft] = useState<{ src: string; rotation: number; zoom: number } | null>(null);

  const pickPhoto = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setPhotoError('Choose an image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPhotoDraft({ src: String(reader.result), rotation: 0, zoom: 1 });
      setPhotoError('');
    };
    reader.onerror = () => setPhotoError('Could not read that photo. Try another image.');
    reader.readAsDataURL(file);
  };

  const applyCrop = (): Promise<string | null> =>
    new Promise((resolve) => {
      if (!photoDraft) {
        resolve(null);
        return;
      }
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(null);
          return;
        }
        context.fillStyle = '#000';
        context.fillRect(0, 0, 256, 256);
        context.save();
        context.translate(128, 128);
        context.rotate((photoDraft.rotation * Math.PI) / 180);
        // Match the preview exactly: object-fit: cover fit, then the zoom.
        // Drawing at natural size used to crop far tighter than the preview.
        const coverScale = Math.max(256 / image.width, 256 / image.height) * photoDraft.zoom;
        context.scale(coverScale, coverScale);
        context.drawImage(image, -image.width / 2, -image.height / 2);
        context.restore();
        const url = canvas.toDataURL('image/jpeg', 0.8);
        setPhotoUrl(url);
        setPhotoDraft(null);
        resolve(url);
      };
      image.onerror = () => {
        setPhotoError('Could not read that photo. Try another image.');
        resolve(null);
      };
      image.src = photoDraft.src;
    });

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      // Never silently discard an un-applied crop.
      const cropped = photoDraft ? await applyCrop() : null;
      await updateProfile({ name: name.trim(), photoUrl: cropped ?? photoUrl, dateOfBirth, gender });
      onClose();
    } catch (error: any) {
      toast(`Could not save profile: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit profile"
      subtitle="These details are saved to your Auralis account in the cloud."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void submit()} disabled={!name.trim() || busy} icon={busy ? <Spinner size={16} /> : <Check size={16} />}>
            Save profile
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <div className="profile-photo-row">
          <span className="profile-photo-preview">
            {photoUrl ? <img src={photoUrl} alt="Profile" /> : <UserRound size={28} />}
          </span>
          <label className="btn btn-secondary btn-sm profile-photo-button">
            Add photo
            <input type="file" accept="image/*" hidden onChange={(event) => pickPhoto(event.target.files?.[0])} />
          </label>
          {photoUrl ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPhotoUrl('')}>Remove</button>
          ) : null}
        </div>
        {photoDraft ? (
          <div className="profile-crop">
            <div className="profile-crop-frame">
              <img
                src={photoDraft.src}
                alt="Crop preview"
                style={{ transform: `rotate(${photoDraft.rotation}deg) scale(${photoDraft.zoom})` }}
              />
            </div>
            <div className="profile-crop-controls">
              <button type="button" onClick={() => setPhotoDraft({ ...photoDraft, rotation: (photoDraft.rotation + 90) % 360 })}>
                Rotate 90°
              </button>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={photoDraft.zoom}
                aria-label="Crop zoom"
                onChange={(event) => setPhotoDraft({ ...photoDraft, zoom: Number(event.target.value) })}
              />
              <button type="button" onClick={() => void applyCrop()}>Apply</button>
              <button type="button" onClick={() => setPhotoDraft(null)}>Cancel</button>
            </div>
            <p className="dialog-hint">Rotate and zoom to crop your square profile photo.</p>
          </div>
        ) : null}
        {photoError ? <p className="dialog-hint">{photoError}</p> : null}
        <label className="field">
          <span>Name</span>
          <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} placeholder="Your name" />
        </label>
        <label className="field">
          <span>Date of birth</span>
          <input type="date" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} />
        </label>
        <label className="field">
          <span>Gender</span>
          <select value={gender} onChange={(event) => setGender(event.target.value)}>
            <option value="">Prefer not to say</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
          </select>
        </label>
      </div>
    </Modal>
  );
}

export function AppUpdateDialog() {
  const info = useUpdateStore((state) => state.available);
  const prompt = useUpdateStore((state) => state.prompt);
  const dismiss = useUpdateStore((state) => state.dismiss);
  const install = useUpdateStore((state) => state.install);
  const busy = useUpdateStore((state) => state.busy);
  const progress = useUpdateStore((state) => state.progress);
  const forced = prompt === 'mandatory';

  if (!prompt || !info) return null;
  return (
    <Modal
      open
      dismissible={!forced}
      onClose={dismiss}
      title="Update available"
      subtitle={
        forced
          ? `Auralis ${info.versionName} has been waiting for over a day. Update now to continue.`
          : `Auralis ${info.versionName} is ready to download.`
      }
      footer={
        <>
          {forced ? null : (
            <Button variant="ghost" onClick={dismiss} disabled={busy}>Later</Button>
          )}
          <Button variant="primary" disabled={busy} icon={busy ? <Spinner size={16} /> : <Download size={16} />} onClick={() => void install()}>
            {busy ? progress || 'Working…' : 'Update now'}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <p className="dialog-hint">
          The APK is downloaded inside Auralis, checked against its published SHA-256, then handed to the
          Android installer. You only need to confirm the install.
        </p>
        {info.notes ? <p className="dialog-hint">{info.notes}</p> : null}
      </div>
    </Modal>
  );
}

const GLASS_INTRO_KEY = 'auralis.glassIntro.v108';

function hasSeenGlassIntro(): boolean {
  try {
    return Boolean(window.localStorage.getItem(GLASS_INTRO_KEY));
  } catch {
    return false;
  }
}

function rememberGlassIntro(): void {
  try {
    window.localStorage.setItem(GLASS_INTRO_KEY, '1');
  } catch {
    // Private browsing can block storage; the dialog simply appears again.
  }
}

/**
 * One-time 1.0.8 introduction. Glassy mode is off in the new baseline, so this
 * is the only moment we ask people to try it. "Try later" is a real dismiss:
 * either choice records the version and the dialog never returns.
 */
export function GlassyIntroDialog() {
  const ready = useAppStore((state) => state.ready);
  const updatePrompt = useUpdateStore((state) => state.prompt);
  const welcomeName = useAuthStore((state) => state.welcomeName);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!ready || updatePrompt || welcomeName || hasSeenGlassIntro()) return;
    const timer = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(timer);
  }, [ready, updatePrompt, welcomeName]);

  const dismiss = () => {
    rememberGlassIntro();
    setOpen(false);
  };

  const tryNow = () => {
    rememberGlassIntro();
    setOpen(false);
    useUiStore.getState().spotlightGlassy();
    useNavStore.getState().navigate({ page: 'settings', tab: 'appearance' });
  };

  if (!open || updatePrompt) return null;

  return (
    <Modal
      open
      onClose={dismiss}
      title="Introducing the new Glassy look"
      subtitle="Auralis 1.0.8 — a softer, more layered finish."
      width={460}
      className="glassy-intro-modal"
      footer={
        <>
          <Button variant="ghost" onClick={dismiss}>
            Try later
          </Button>
          <Button variant="primary" icon={<Sparkles size={16} />} onClick={tryNow}>
            Try now
          </Button>
        </>
      }
    >
      <div className="glassy-intro">
        <div className="glassy-intro-art" aria-hidden="true">
          <span className="glassy-intro-orb glassy-intro-orb-a" />
          <span className="glassy-intro-orb glassy-intro-orb-b" />
          <span className="glassy-intro-badge">
            <Sparkles size={13} /> NEW IN 1.0.8
          </span>
          <div className="glassy-intro-demo">
            <div className="glassy-intro-demo-search">
              <span className="glassy-intro-demo-dot" />
              <span className="glassy-intro-demo-line" />
            </div>
            <div className="glassy-intro-demo-row">
              <span className="glassy-intro-demo-art" />
              <span className="glassy-intro-demo-copy">
                <span />
                <span />
              </span>
              <span className="glassy-intro-demo-play" />
            </div>
          </div>
        </div>
        <p className="glassy-intro-text">
          Frosted bars, a blurred player and translucent menus. Glassy mode is off by default in 1.0.8 — tap it on
          when you want a softer, more layered Auralis.
        </p>
        <ul className="glassy-intro-points">
          <li>Real backdrop blur for the search bar, player and dock.</li>
          <li>One switch in Appearance. Turn it back off any time.</li>
        </ul>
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
              } catch (error: any) {
                toast(`Could not save cookies: ${error?.message || error}`, 'error');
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
              } catch (error: any) {
                toast(`Sign-in failed: ${error?.message || error}`, 'error');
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
                try {
                  const next = await login();
                  if (next.hasCookies) onClose();
                } catch (error: any) {
                  toast(`Sign-in failed: ${error?.message || error}`, 'error');
                }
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
    case 'cookie':
      return <CookieDialog onClose={onClose} />;
    case 'yt-playlist':
      return <YouTubePlaylistDialog track={dialog.track} onClose={onClose} />;
    case 'import-playlist':
      return <ImportPlaylistDialog onClose={onClose} />;
    case 'edit-profile':
      return <EditProfileDialog onClose={onClose} />;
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
