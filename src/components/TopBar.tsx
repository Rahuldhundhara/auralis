import { ChevronLeft, ChevronRight, Download, Loader2, UserRound } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { useNavStore } from '../stores/nav';
import { useUpdaterStore } from '../stores/updater';
import { initials } from '../lib/format';
import { isAndroidShell } from '../lib/platform';
import { IconButton } from './primitives';
import { AndroidSearchLauncher, SearchField } from './SearchField';
import { WindowControls } from './WindowControls';

export function TopBar() {
  const canBack = useNavStore((state) => state.index > 0);
  const canForward = useNavStore((state) => state.index < state.entries.length - 1);
  const back = useNavStore((state) => state.back);
  const forward = useNavStore((state) => state.forward);
  const navigate = useNavStore((state) => state.navigate);
  const route = useNavStore((state) => state.entries[state.index] || { page: 'home' as const });
  const showMobileBack =
    canBack &&
    !['home', 'explore', 'search', 'library', 'liked', 'recent', 'downloads', 'history', 'settings'].includes(route.page);
  // The dedicated Search page owns its search field (hero on the landing view,
  // inline field on results). Showing the launcher there would duplicate it.
  const hideMobileSearch = isAndroidShell && route.page === 'search';
  const user = useAuthStore((state) => state.user);
  const updateState = useUpdaterStore((state) => state.state);
  const setUpdateOpen = useUpdaterStore((state) => state.setDialogOpen);
  const update = updateState?.update;
  const updateBusy = updateState?.phase === 'downloading' || updateState?.phase === 'installing';

  return (
    <header className="top-bar">
      <div className="top-mobile-leading">
        {showMobileBack ? (
          <IconButton label="Go back" size="sm" onClick={back}>
            <ChevronLeft size={21} />
          </IconButton>
        ) : (
          <img src="./icon.png" alt="" className="top-mobile-logo" draggable={false} />
        )}
      </div>
      <div className="top-nav-buttons">
        <IconButton label="Go back" size="sm" onClick={back} disabled={!canBack}>
          <ChevronLeft size={20} />
        </IconButton>
        <IconButton label="Go forward" size="sm" onClick={forward} disabled={!canForward}>
          <ChevronRight size={20} />
        </IconButton>
      </div>
      <div className="top-search">
        {hideMobileSearch ? null : isAndroidShell ? (
          <AndroidSearchLauncher />
        ) : (
          <SearchField />
        )}
      </div>
      <div className="top-actions">
        {update ? (
          <button
            type="button"
            className={`update-chip ${updateBusy ? 'is-busy' : ''}`}
            onClick={() => setUpdateOpen(true)}
            title={`Update to Auralis ${update.version}`}
            aria-label={`Update available: Auralis ${update.version}`}
          >
            {updateBusy ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
            <span className="update-chip-label">Update</span>
            <span className="update-chip-dot" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="account-chip"
          onClick={() => navigate({ page: 'settings', tab: 'account' })}
          title="Account"
        >
          {user?.photoURL ? (
            <img src={user.photoURL} alt={user.displayName} className="account-avatar" referrerPolicy="no-referrer" />
          ) : (
            <span className="account-avatar account-avatar-fallback">{user ? initials(user.displayName) : <UserRound size={15} />}</span>
          )}
          <span className="account-name">{user?.displayName || 'Account'}</span>
        </button>
      </div>
      {!isAndroidShell ? <div className="topbar-drag-region" aria-hidden="true" /> : null}
      {!isAndroidShell ? <WindowControls className="is-topbar" /> : null}
    </header>
  );
}
