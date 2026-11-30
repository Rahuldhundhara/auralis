import { ChevronLeft, ChevronRight, LogIn, Sliders } from 'lucide-react';
import { useNavStore } from '../stores/nav';
import { useUiStore } from '../stores/ui';
import { useAuthStore } from '../stores/auth';
import { Artwork, IconButton } from './primitives';
import { SearchField } from './SearchField';
import { NotificationBell } from './NotificationCenter';

export function TopBar() {
  const canBack = useNavStore((state) => state.index > 0);
  const canForward = useNavStore((state) => state.index < state.entries.length - 1);
  const back = useNavStore((state) => state.back);
  const forward = useNavStore((state) => state.forward);
  const navigate = useNavStore((state) => state.navigate);
  const openOnboarding = useUiStore((state) => state.openOnboarding);
  const profile = useAuthStore((state) => state.profile);
  const user = useAuthStore((state) => state.user);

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
        <button
          type="button"
          className="top-customize-taste"
          onClick={() => void openOnboarding()}
          title="Customize Your Taste"
          aria-label="Customize Your Taste"
        >
          <Sliders size={16} />
          <span>Customize Your Taste</span>
        </button>

        <NotificationBell />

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
