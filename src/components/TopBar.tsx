import { ChevronLeft, ChevronRight, Download, LogIn } from 'lucide-react';
import { useNavStore } from '../stores/nav';
import { useAuthStore } from '../stores/auth';
import { Artwork, IconButton } from './primitives';
import { SearchField } from './SearchField';
import { NotificationBell } from './NotificationCenter';
import { useUpdateStore } from '../stores/update';

export function TopBar() {
  const canBack = useNavStore((state) => state.index > 0);
  const canForward = useNavStore((state) => state.index < state.entries.length - 1);
  const back = useNavStore((state) => state.back);
  const forward = useNavStore((state) => state.forward);
  const navigate = useNavStore((state) => state.navigate);
  const profile = useAuthStore((state) => state.profile);
  const user = useAuthStore((state) => state.user);
  const updateInfo = useUpdateStore((state) => state.info);
  const openUpdateGate = useUpdateStore((state) => state.openGate);

  return (
    <header className="top-bar">
      <div className="top-nav-buttons">
        <IconButton label="Go back" size="sm" onClick={back} disabled={!canBack}>
          <ChevronLeft size={18} />
        </IconButton>
        <IconButton label="Go forward" size="sm" onClick={forward} disabled={!canForward}>
          <ChevronRight size={18} />
        </IconButton>
      </div>

      <div className="top-search">
        <SearchField />
      </div>

      <div className="top-actions">
        <NotificationBell />

        {updateInfo ? (
          <button
            type="button"
            className="top-update-btn"
            onClick={openUpdateGate}
            title={`Auralis ${updateInfo.version} is available`}
            aria-label={`Update to Auralis ${updateInfo.version}`}
          >
            <Download size={15} />
            <span>Update</span>
          </button>
        ) : null}

        <button
          type="button"
          className={`account-chip ${user && profile ? 'profile-chip' : 'login-chip'}`}
          onClick={() => navigate({ page: 'settings', tab: 'account' })}
          title={profile?.name || 'Login'}
          aria-label={profile?.name || 'Login'}
        >
          {user && profile?.photoURL ? (
            <Artwork src={profile.photoURL} alt={profile.name} round className="account-avatar" />
          ) : user && profile ? (
            <span className="account-avatar account-avatar-fallback">
              {(profile.name || 'A').charAt(0).toUpperCase()}
            </span>
          ) : (
            <LogIn size={15} />
          )}
          <span className="account-name">{profile?.name || 'Login'}</span>
        </button>
      </div>
    </header>
  );
}
