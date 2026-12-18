import { useMemo } from 'react';
import {
  BarChart3,
  Camera,
  Clock3,
  Disc3,
  Download,
  Heart,
  LibraryBig,
  ListMusic,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { LocalPlaylist } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore, type Route } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useCloudStore, type CloudPlaylist } from '../stores/cloud';
import { confirmDialog, toast, useUiStore } from '../stores/ui';
import { formatBytes, formatLongDuration, shuffleArray, timeAgo } from '../lib/format';
import { isAndroidShell } from '../lib/platform';
import { Artwork, Button, EmptyState, IconButton } from '../components/primitives';
import { MediaCard } from '../components/MediaCard';
import { TrackList } from '../components/TrackList';

type LibraryTab = 'playlists' | 'songs' | 'history' | 'albums' | 'artists' | 'downloads' | 'recent';

const TABS: Array<{ id: LibraryTab; label: string; icon: React.ReactNode }> = [
  { id: 'playlists', label: 'Playlists', icon: <ListMusic size={16} /> },
  { id: 'songs', label: 'Liked songs', icon: <Heart size={16} /> },
  { id: 'history', label: 'History', icon: <Clock3 size={16} /> },
  { id: 'albums', label: 'Albums', icon: <Disc3 size={16} /> },
  { id: 'artists', label: 'Artists', icon: <UserRound size={16} /> },
  { id: 'downloads', label: 'Downloads', icon: <Download size={16} /> },
  { id: 'recent', label: 'Recently played', icon: <Clock3 size={16} /> },
];

function CloudPlaylistCard({ playlist }: { playlist: CloudPlaylist }) {
  const navigate = useNavStore((state) => state.navigate);
  const openMenu = useUiStore((state) => state.openMenu);
  const openDialog = useUiStore((state) => state.openDialog);
  const deletePlaylist = useCloudStore((state) => state.deletePlaylist);
  const editable: LocalPlaylist = {
    id: playlist.id,
    name: playlist.name,
    description: playlist.description || '',
    cover: playlist.cover,
    tracks: playlist.songs,
    createdAt: 0,
    updatedAt: 0,
  };
  const menu = (event: React.MouseEvent) => {
    event.preventDefault();
    openMenu(event.clientX, event.clientY, [
      { label: 'Play', icon: Play, onClick: () => playlist.songs.length && usePlayerStore.getState().playQueue(playlist.songs, 0) },
      { separator: true },
      { label: 'Edit details', icon: Pencil, onClick: () => openDialog({ type: 'rename-playlist', playlist: editable }) },
      { label: 'Change cover', icon: Camera, onClick: () => openDialog({ type: 'rename-playlist', playlist: editable }) },
      { separator: true },
      {
        label: 'Delete playlist',
        icon: Trash2,
        danger: true,
        onClick: () =>
          confirmDialog({
            title: 'Delete playlist?',
            message: `“${playlist.name}” will be removed from your cloud library.`,
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
              await deletePlaylist(playlist.id);
              toast('Playlist deleted.', 'success');
            },
          }),
      },
    ]);
  };
  return (
    <article className="media-card media-card-grid local-card" onContextMenu={menu}>
      <div className="card-art-wrap">
        <button type="button" className="card-art-button" onClick={() => navigate({ page: 'local', id: playlist.id })} title={playlist.name}>
          <Artwork src={playlist.cover || playlist.songs[0]?.thumbnail} alt={playlist.name} className="card-art" />
          <span className="card-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>
        </button>
        <IconButton label="More options" size="sm" className="card-more" onClick={menu}><MoreHorizontal size={17} /></IconButton>
      </div>
      <button type="button" className="card-text" onClick={() => navigate({ page: 'local', id: playlist.id })}>
        <span className="card-title">{playlist.name}</span>
        <span className="card-subtitle">{playlist.songs.length} {playlist.songs.length === 1 ? 'song' : 'songs'} · Synced</span>
      </button>
    </article>
  );
}

function playlistCover(playlist: LocalPlaylist): string | undefined {
  return playlist.cover || playlist.tracks.find((track) => track.thumbnail)?.thumbnail;
}

function LocalPlaylistCard({ playlist }: { playlist: LocalPlaylist }) {
  const navigate = useNavStore((state) => state.navigate);
  const openMenu = useUiStore((state) => state.openMenu);
  const openDialog = useUiStore((state) => state.openDialog);
  const deletePlaylist = useAppStore((state) => state.deletePlaylist);
  const duration = playlist.tracks.reduce((sum, track) => sum + (track.duration || 0), 0);

  const menu = (event: React.MouseEvent) => {
    event.preventDefault();
    openMenu(event.clientX, event.clientY, [
      { label: 'Open playlist', icon: ListMusic, onClick: () => navigate({ page: 'local', id: playlist.id }) },
      { label: 'Play', icon: Play, onClick: () => playlist.tracks.length && usePlayerStore.getState().playQueue(playlist.tracks, 0) },
      { label: 'Shuffle', icon: Shuffle, onClick: () => playlist.tracks.length && usePlayerStore.getState().playQueue(shuffleArray(playlist.tracks), 0) },
      { separator: true },
      { label: 'Edit details', icon: Pencil, onClick: () => openDialog({ type: 'rename-playlist', playlist }) },
      { label: 'Change cover', icon: Camera, onClick: () => openDialog({ type: 'rename-playlist', playlist }) },
      {
        label: 'Delete playlist',
        icon: Trash2,
        danger: true,
        onClick: () =>
          confirmDialog({
            title: 'Delete playlist?',
            message: `“${playlist.name}” will be removed. This cannot be undone.`,
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
              await deletePlaylist(playlist.id);
              toast('Playlist deleted.', 'success');
            },
          }),
      },
    ]);
  };

  return (
    <article className="media-card media-card-grid local-card" onContextMenu={menu}>
      <div className="card-art-wrap">
        <button type="button" className="card-art-button" onClick={() => navigate({ page: 'local', id: playlist.id })} title={playlist.name}>
          <Artwork src={playlistCover(playlist)} alt={playlist.name} className="card-art" />
          <span className="card-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>
        </button>
        <IconButton label="More options" size="sm" className="card-more" onClick={menu}>
          <MoreHorizontal size={17} />
        </IconButton>
      </div>
      <button type="button" className="card-text" onClick={() => navigate({ page: 'local', id: playlist.id })}>
        <span className="card-title">{playlist.name}</span>
        <span className="card-subtitle">
          {playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'}
          {duration ? ` · ${formatLongDuration(duration)}` : ''}
        </span>
      </button>
    </article>
  );
}

export function LibraryPage({ tab: initialTab }: { tab?: LibraryTab }) {
  const tab: LibraryTab = initialTab || 'playlists';
  const library = useAppStore((state) => state.library);
  const navigate = useNavStore((state) => state.navigate);
  const openDialog = useUiStore((state) => state.openDialog);
  const refreshLibrary = useAppStore((state) => state.refreshLibrary);
  const clearRecent = useAppStore((state) => state.clearRecent);
  const cloudUid = useCloudStore((state) => state.uid);
  const cloudLiked = useCloudStore((state) => state.liked);
  const cloudHistory = useCloudStore((state) => state.history);
  const cloudPlaylists = useCloudStore((state) => state.playlists);
  const liked = cloudUid ? cloudLiked : library.liked;
  const recent = cloudUid && useCloudStore.getState().recent.length ? useCloudStore.getState().recent : library.recent;

  const downloadedTracks = useMemo(
    () => library.downloads.filter((item) => item.status === 'done').map((item) => item.track),
    [library.downloads],
  );
  const downloadBytes = library.downloads.reduce((sum, item) => sum + (item.size || 0), 0);
  const routeFor = (next: LibraryTab): Route => ({ page: 'library', tab: next });

  const playTracks = (tracks: typeof library.liked, shuffle = false) => {
    if (!tracks.length) {
      toast('Nothing to play here yet.', 'info');
      return;
    }
    usePlayerStore.getState().playQueue(shuffle ? shuffleArray(tracks) : tracks, 0);
  };

  const stats: Array<{ id: LibraryTab; value: number; label: string }> = [
    { id: 'playlists', value: library.playlists.length, label: 'Playlists' },
    { id: 'songs', value: liked.length, label: 'Liked songs' },
    { id: 'history', value: cloudHistory.length, label: 'History' },
    { id: 'albums', value: library.savedAlbums.length, label: 'Albums' },
    { id: 'artists', value: library.savedArtists.length, label: 'Artists' },
    { id: 'downloads', value: downloadedTracks.length, label: 'Downloads' },
    { id: 'recent', value: recent.length, label: 'Recent' },
  ];

  const tiles = [
    ...library.savedAlbums.map((album) => album.thumbnail),
    ...library.playlists.map(playlistCover),
    ...downloadedTracks.map((track) => track.thumbnail),
  ].filter(Boolean).slice(0, 4);

  return (
    <div className="page library-page">
      <header className="page-hero library-hero">
        <div className="library-hero-copy">
          <span className="eyebrow"><LibraryBig size={14} /> Your collection</span>
          <h1>Library</h1>
          <div className="library-stats">
            {stats.map((stat) => (
              <button type="button" key={stat.id} className="library-stat" onClick={() => navigate(routeFor(stat.id))}>
                <strong>{stat.value}</strong>
                <span>{stat.label}</span>
              </button>
            ))}
          </div>
          <div className="library-hero-actions">
            <Button variant="primary" icon={<Plus size={17} />} onClick={() => openDialog({ type: 'create-playlist' })}>
              New playlist
            </Button>
            <Button variant="secondary" icon={<Shuffle size={17} />} onClick={() => playTracks(liked, true)}>
              Shuffle liked
            </Button>
          </div>
        </div>
        <div className="library-hero-art" aria-hidden="true">
          {tiles.map((src, index) => (
            <Artwork key={`${src}-${index}`} src={src} alt="" className={`hero-tile hero-tile-${index + 1}`} />
          ))}
          {!tiles.length ? (
            <div className="hero-tile hero-tile-placeholder"><LibraryBig size={46} /></div>
          ) : null}
        </div>
      </header>

      <div className="library-tabs" role="tablist">
        {TABS.map((entry) => (
          <button
            type="button"
            key={entry.id}
            role="tab"
            aria-selected={tab === entry.id}
            className={`library-tab ${tab === entry.id ? 'is-active' : ''}`}
            onClick={() => navigate(routeFor(entry.id), true)}
          >
            {entry.icon}
            {entry.label}
          </button>
        ))}
      </div>

      {tab === 'playlists' ? (
        <section className="library-section">
          <div className="section-heading">
            <h2>Playlists</h2>
            <Button variant="outline" size="sm" icon={<Plus size={16} />} onClick={() => openDialog({ type: 'create-playlist' })}>
              Create
            </Button>
          </div>
          {(cloudUid ? cloudPlaylists : library.playlists).length ? (
            <div className="media-grid library-playlist-grid">
              <button type="button" className="create-playlist-card" onClick={() => openDialog({ type: 'create-playlist' })}>
                <span className="create-playlist-icon"><Plus size={26} /></span>
                <strong>New playlist</strong>
              </button>
              {cloudUid
                ? cloudPlaylists.map((playlist) => <CloudPlaylistCard key={playlist.id} playlist={playlist} />)
                : library.playlists.map((playlist) => <LocalPlaylistCard key={playlist.id} playlist={playlist} />)}
            </div>
          ) : (
            <EmptyState
              icon={<ListMusic size={27} />}
              title="No playlists yet"
              message="Create a playlist for a mood, a drive or a late-night session."
              action={<Button variant="primary" icon={<Plus size={16} />} onClick={() => openDialog({ type: 'create-playlist' })}>Create playlist</Button>}
            />
          )}
        </section>
      ) : null}

      {tab === 'songs' ? (
        <section className="library-section">
          <div className="section-heading">
            <h2>Liked songs</h2>
            <div className="section-heading-actions">
              <Button variant="primary" size="sm" icon={<Play size={16} fill="currentColor" />} disabled={!liked.length} onClick={() => playTracks(liked)}>Play</Button>
              <IconButton label="Shuffle liked songs" size="md" variant="surface" onClick={() => playTracks(liked, true)} disabled={!liked.length}><Shuffle size={17} /></IconButton>
            </div>
          </div>
          {liked.length ? (
            <div className="shelf-list-card"><TrackList tracks={liked} showArt showAlbum /></div>
          ) : (
            <EmptyState
              icon={<Heart size={27} />}
              title="No liked songs yet"
              message="Tap the heart on any song to keep it here."
              action={<Button variant="primary" icon={<BarChart3 size={16} />} onClick={() => navigate({ page: 'explore' })}>Find music</Button>}
            />
          )}
        </section>
      ) : null}

      {tab === 'history' ? (
        <section className="library-section">
          <div className="section-heading"><h2>Listening history</h2></div>
          {cloudHistory.length ? (
            <div className="shelf-list-card"><TrackList tracks={cloudHistory} showArt showAlbum /></div>
          ) : (
            <EmptyState
              icon={<Clock3 size={27} />}
              title="No history yet"
              message="Songs you listen to for more than five seconds appear here."
              action={<Button variant="primary" onClick={() => navigate({ page: 'home' })}>Go to Home</Button>}
            />
          )}
        </section>
      ) : null}

      {tab === 'albums' ? (
        <section className="library-section">
          <div className="section-heading"><h2>Saved albums</h2></div>
          {library.savedAlbums.length ? (
            <div className="media-grid">{library.savedAlbums.map((album) => <MediaCard key={album.id} card={album} variant="grid" />)}</div>
          ) : (
            <EmptyState icon={<Disc3 size={27} />} title="No saved albums" message="Save an album from its page and it will wait for you here." action={<Button variant="primary" onClick={() => navigate({ page: 'explore', tab: 'new' })}>Browse new releases</Button>} />
          )}
        </section>
      ) : null}

      {tab === 'artists' ? (
        <section className="library-section">
          <div className="section-heading"><h2>Artists you follow</h2></div>
          {library.savedArtists.length ? (
            <div className="media-grid artist-grid">{library.savedArtists.map((artist) => <MediaCard key={artist.id} card={artist} variant="grid" />)}</div>
          ) : (
            <EmptyState icon={<UserRound size={27} />} title="No artists followed" message="Follow an artist to keep their page within reach." action={<Button variant="primary" onClick={() => navigate({ page: 'explore' })}>Discover artists</Button>} />
          )}
        </section>
      ) : null}

      {tab === 'downloads' ? (
        <section className="library-section">
          <div className="section-heading">
            <h2>Downloads</h2>
            <div className="section-heading-actions">
              <span className="setting-static">{downloadBytes ? formatBytes(downloadBytes) : '0 B'}</span>
              <Button variant="outline" size="sm" icon={<Download size={16} />} onClick={() => navigate({ page: 'downloads' })}>Manage downloads</Button>
            </div>
          </div>
          {downloadedTracks.length ? (
            <div className="shelf-list-card"><TrackList tracks={downloadedTracks} showArt showAlbum emptyText="No downloaded songs yet." /></div>
          ) : (
            <EmptyState icon={<Download size={27} />} title="Nothing downloaded yet" message="Download songs from any track menu to listen without a connection." action={<Button variant="primary" onClick={() => navigate({ page: 'explore' })}>Find music</Button>} />
          )}
          <button type="button" className="text-button" onClick={() => void refreshLibrary()}>Refresh library · {timeAgo(Date.now())}</button>
        </section>
      ) : null}

      {tab === 'recent' ? (
        <section className="library-section">
          <div className="section-heading">
            <h2>Recently played</h2>
            <div className="section-heading-actions">
              <Button variant="primary" size="sm" icon={<Play size={16} fill="currentColor" />} disabled={!library.recent.length} onClick={() => playTracks(library.recent)}>Play</Button>
              <Button variant="outline" size="sm" icon={<Trash2 size={15} />} disabled={!library.recent.length} onClick={() => confirmDialog({ title: 'Clear listening history?', message: 'Recently played songs will be cleared from this device.', confirmLabel: 'Clear history', danger: true, onConfirm: async () => { await clearRecent(); } })}>Clear</Button>
            </div>
          </div>
          {library.recent.length ? (
            <div className="shelf-list-card"><TrackList tracks={library.recent} showArt showAlbum /></div>
          ) : (
            <EmptyState icon={<Clock3 size={27} />} title="Nothing played yet" message="Songs you play will appear here so you can jump back in." action={<Button variant="primary" onClick={() => navigate({ page: 'home' })}>Go to Home</Button>} />
          )}
        </section>
      ) : null}

      <p className="library-footnote">
        {isAndroidShell ? 'Your library and downloads stay on this device.' : 'Your library and downloads stay on this PC.'}
      </p>
    </div>
  );
}
