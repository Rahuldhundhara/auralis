import { useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, LogIn, Sliders } from 'lucide-react';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { useUiStore } from '../stores/ui';
import { IconButton } from './primitives';
import { SearchField } from './SearchField';
import { NotificationBell } from './NotificationCenter';

export function TopBar() {
  const canBack = useNavStore((state) => state.index > 0);
  const canForward = useNavStore((state) => state.index < state.entries.length - 1);
  const back = useNavStore((state) => state.back);
  const forward = useNavStore((state) => state.forward);
  const navigate = useNavStore((state) => state.navigate);
  const session = useAppStore((state) => state.session);
  const login = useAppStore((state) => state.login);
  const openOnboarding = useUiStore((state) => state.openOnboarding);
  const toast = useUiStore((state) => state.toast);
  const [signingIn, setSigningIn] = useState(false);

  const openLogin = async () => {
    if (session.hasCookies) {
      navigate({ page: 'settings', tab: 'account' });
      return;
    }
    if (signingIn) return;
    setSigningIn(true);
    try {
      await login();
    } catch (error: any) {
      toast(`Sign in failed: ${error?.message || error}`, 'error');
      navigate({ page: 'settings', tab: 'account' });
    } finally {
      setSigningIn(false);
    }
  };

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
          className="account-chip login-chip"
          onClick={() => void openLogin()}
          title="Login"
          aria-label="Login"
          aria-busy={signingIn}
          disabled={signingIn}
        >
          {signingIn ? <Loader2 size={15} className="spin" /> : <LogIn size={15} />}
          <span className="account-name">{signingIn ? 'Signing in…' : 'Login'}</span>
        </button>
      </div>
    </header>
  );
}
