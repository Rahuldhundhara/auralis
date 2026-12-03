import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Home,
  LibraryBig,
  Link2,
  ListMusic,
  Plus,
  Search,
  Settings,
  UserRound,
} from 'lucide-react';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';
import { useCloudStore } from '../stores/cloud';
import { useNavStore } from '../stores/nav';
import { useUiStore } from '../stores/ui';
import { initials } from '../lib/format';
import { Artwork, IconButton } from './primitives';

function NavItem({
  icon,
  label,
  active,
  collapsed,
  badge,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  collapsed: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`sidebar-item ${active ? 'is-active' : ''} ${collapsed ? 'is-collapsed' : ''}`}
      onClick={onClick}
      title={collapsed ? label : undefined}
    >
      <span className="sidebar-icon">{icon}</span>
      {!collapsed ? (
        <>
          <span className="sidebar-label">{label}</span>
          {badge ? <span className="sidebar-badge">{badge > 999 ? '999+' : badge}</span> : null}
        </>
      ) : null}
    </button>
  );
}

export function Sidebar() {
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const setCollapsed = useUiStore((state) => state.setSidebarCollapsed);
  const navigate = useNavStore((state) => state.navigate);
  const route = useNavStore((state) => state.entries[state.index]);
  const user = useAuthStore((state) => state.user);
  const localPlaylists = useAppStore((state) => state.library.playlists);
  const cloudPlaylists = useCloudStore((state) => state.playlists);
  const cloudUid = useCloudStore((state) => state.uid);
  const openDialog = useUiStore((state) => state.openDialog);
  const updateSettings = useUiStore((state) => state.setSidebarCollapsed);

  const playlists = cloudUid
    ? cloudPlaylists.map((playlist) => ({
        id: playlist.id,
        name: playlist.name,
        count: playlist.songs.length,
        cover: playlist.cover || playlist.songs.find((track) => track.thumbnail)?.thumbnail,
      }))
    : localPlaylists.map((playlist) => ({
        id: playlist.id,
        name: playlist.name,
        count: playlist.tracks.length,
        cover: playlist.cover || playlist.tracks.find((track) => track.thumbnail)?.thumbnail,
      }));
  const createPlaylist = () => openDialog({ type: 'create-playlist' });

  const toggleCollapsed = () => {
    setCollapsed(!collapsed);
    updateSettings(!collapsed);
  };

  return (
    <aside className={`sidebar ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="sidebar-brand">
        <img src="./icon.png" alt="" className="sidebar-brand-logo" draggable={false} />
        {!collapsed ? (
          <div className="sidebar-brand-copy">
            <strong>Auralis</strong>
            <span>Music</span>
          </div>
        ) : null}
        <button
          type="button"
          className="sidebar-collapse sidebar-collapse-arrow"
          onClick={toggleCollapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        </button>
      </div>
      <div className="sidebar-top">
        <nav className="sidebar-section">
          {!collapsed ? <div className="sidebar-section-title">Discover</div> : null}
          <NavItem
            icon={<Home size={20} />}
            label="Home"
            collapsed={collapsed}
            active={route.page === 'home'}
            onClick={() => navigate({ page: 'home' })}
          />
          <NavItem
            icon={<Compass size={20} />}
            label="Explore"
            collapsed={collapsed}
            active={route.page === 'explore'}
            onClick={() => navigate({ page: 'explore' })}
          />
          <NavItem
            icon={<Search size={20} />}
            label="Search"
            collapsed={collapsed}
            active={route.page === 'search'}
            onClick={() => navigate({ page: 'search' })}
          />
        </nav>

        <nav className="sidebar-section">
          {!collapsed ? <div className="sidebar-section-title">Your collection</div> : null}
          <NavItem
            icon={<LibraryBig size={20} />}
            label="Library"
            collapsed={collapsed}
            active={route.page === 'library'}
            onClick={() => navigate({ page: 'library' })}
          />
        </nav>
      </div>

      <div className="sidebar-playlists">
        {!collapsed ? (
          <div className="playlist-title-row">
            <div className="sidebar-section-title">Playlists</div>
            <IconButton label="Create playlist" size="sm" onClick={createPlaylist}>
              <Plus size={16} />
            </IconButton>
          </div>
        ) : null}
        <div className="playlist-scroll">
          {playlists.map((playlist) => (
            <button
              type="button"
              key={playlist.id}
              className={`sidebar-playlist ${route.page === 'local' && route.id === playlist.id ? 'is-active' : ''}`}
              onClick={() => navigate({ page: 'local', id: playlist.id })}
              title={collapsed ? playlist.name : undefined}
            >
              <Artwork src={playlist.cover} alt="" className="sidebar-playlist-art" />
              {!collapsed ? (
                <span className="sidebar-playlist-text">
                  <span className="sidebar-playlist-name">{playlist.name}</span>
                  <span className="sidebar-playlist-meta">
                    {playlist.count} {playlist.count === 1 ? 'song' : 'songs'}
                  </span>
                </span>
              ) : null}
            </button>
          ))}
          {!collapsed ? (
            <>
              <button type="button" className="sidebar-create-card" onClick={createPlaylist}>
                <span className="sidebar-create-icon"><Plus size={18} /></span>
                <span>
                  <strong>New playlist</strong>
                  <span>Build your own queue</span>
                </span>
              </button>
              <button type="button" className="sidebar-create-card" onClick={() => openDialog({ type: 'import-playlist' })}>
                <span className="sidebar-create-icon"><Link2 size={18} /></span>
                <span>
                  <strong>Import playlist</strong>
                  <span>Spotify or JioSaavn link</span>
                </span>
              </button>
            </>
          ) : null}
        </div>
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`sidebar-account ${collapsed ? 'is-collapsed' : ''} is-connected`}
          onClick={() => navigate({ page: 'settings', tab: 'account' })}
          title={collapsed ? user?.displayName || 'Account' : undefined}
        >
          {user?.photoURL ? (
            <img src={user.photoURL} alt="" className="sidebar-account-avatar" referrerPolicy="no-referrer" />
          ) : (
            <span className="sidebar-account-avatar is-fallback">
              {user ? initials(user.displayName) : <UserRound size={16} />}
            </span>
          )}
          {!collapsed ? (
            <span className="sidebar-account-copy">
              <strong>{user?.displayName || 'Listener'}</strong>
              <span>{user?.email || 'Your account'}</span>
            </span>
          ) : null}
        </button>
        <NavItem
          icon={<Settings size={20} />}
          label="Settings"
          collapsed={collapsed}
          active={route.page === 'settings'}
          onClick={() => navigate({ page: 'settings' })}
        />
      </div>
    </aside>
  );
}
