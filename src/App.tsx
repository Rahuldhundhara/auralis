import {
  Component,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { Route } from './stores/nav';
import { useNavStore } from './stores/nav';
import { useAppStore } from './stores/app';
import { usePlayerStore } from './stores/player';
import { useUiStore } from './stores/ui';
import { isAndroidShell } from './lib/platform';
import { useBrandIcon } from './lib/holiday';
import { Button, ContextMenu, Toasts, useScrollStore } from './components/primitives';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MobileNav } from './components/MobileNav';
import { PlayerBar } from './components/PlayerBar';
import { QueuePanel } from './components/QueuePanel';
import { NowPlaying } from './components/NowPlaying';
import { AuthPage } from './components/AuthPage';
import { AuthLanding } from './components/AuthLanding';
import { WelcomeOverlay } from './components/WelcomeOverlay';
import { useAuthStore } from './stores/auth';
import { startCloudSync, stopCloudSync } from './lib/sync';
import { clearRecommendationCache } from './lib/recommendations';
import { buildDailyMessages } from './lib/dailyNudge';
import { useUpdateStore } from './stores/update';
import { AppUpdateDialog, DialogHost, GlassyIntroDialog } from './components/Dialogs';
import { HomePage } from './pages/Home';
import { ExplorePage } from './pages/Explore';
import { SearchPage } from './pages/Search';
import { DetailPage } from './pages/Detail';
import { LibraryPage } from './pages/Library';
import { LikedPage } from './pages/Liked';
import { RecentPage, HistoryPage } from './pages/Recent';
import { DownloadsPage } from './pages/Downloads';
import { LocalPlaylistPage } from './pages/LocalPlaylist';
import { SettingsPage } from './pages/Settings';
import { OnboardingPage } from './pages/Onboarding';

/* ------------------------------------------------------------------ */
/* Error boundary                                                      */
/* ------------------------------------------------------------------ */

interface BoundaryState {
  error?: Error;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = {};

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Auralis renderer crashed:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="crash-screen">
          <div className="crash-card">
            <span className="crash-icon">
              <AlertTriangle size={30} />
            </span>
            <h1>Something went off-key</h1>
            <p>
              The interface hit an unexpected error. Your library and downloads are safe — reloading usually fixes it.
            </p>
            <pre>{this.state.error.message}</pre>
            <div className="crash-actions">
              <Button
                variant="primary"
                icon={<RefreshCw size={16} />}
                onClick={() => window.location.reload()}
              >
                Reload Auralis
              </Button>
              <Button variant="ghost" onClick={() => this.setState({ error: undefined })}>
                Try again
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/* Route rendering                                                     */
/* ------------------------------------------------------------------ */

function RouteView({ route }: { route: Route }) {
  switch (route.page) {
    case 'home':
      return <HomePage />;
    case 'explore':
      return <ExplorePage tab={route.tab} />;
    case 'search':
      return <SearchPage q={route.q} filter={route.filter} />;
    case 'album':
      return <DetailPage kind="album" id={route.id} />;
    case 'playlist':
      return <DetailPage kind="playlist" id={route.id} />;
    case 'artist':
      return <DetailPage kind="artist" id={route.id} />;
    case 'podcast':
      return <DetailPage kind="podcast" id={route.id} />;
    case 'browse':
      return <DetailPage kind="browse" id={route.id} params={route.params} title={route.title} />;
    case 'library':
      return <LibraryPage tab={route.tab} />;
    case 'liked':
      return <LikedPage />;
    case 'recent':
      return <RecentPage />;
    case 'history':
      return <HistoryPage />;
    case 'downloads':
      return <DownloadsPage />;
    case 'local':
      return <LocalPlaylistPage id={route.id} />;
    case 'settings':
      return <SettingsPage tab={route.tab} />;
    default:
      return <HomePage />;
  }
}

function routeKey(route: Route): string {
  return JSON.stringify(route);
}

/* ------------------------------------------------------------------ */
/* Splash                                                              */
/* ------------------------------------------------------------------ */

function Splash() {
  const brandIcon = useBrandIcon();
  return (
    <div className="splash">
      <div className="splash-glow" aria-hidden="true" />
      <div className="splash-brand">
        <img src={brandIcon} alt="" className="splash-logo" draggable={false} />
        <div className="splash-word">
          <span>Auralis</span>
          <small>{isAndroidShell ? 'Music for Android' : 'Music for Windows'}</small>
        </div>
      </div>
      <div className="splash-eq" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <p>Warming up your library…</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* App shell                                                           */
/* ------------------------------------------------------------------ */

export default function App() {
  const ready = useAppStore((state) => state.ready);
  const startPage = useAppStore((state) => state.settings.startPage);
  const sidebarSetting = useAppStore((state) => state.settings.sidebarCollapsed);
  const entries = useNavStore((state) => state.entries);
  const index = useNavStore((state) => state.index);
  const route = entries[index] || { page: 'home' as const };
  const scrollRef = useRef<HTMLDivElement>(null);
  const startApplied = useRef(false);
  const restoringScroll = useRef(false);
  const restoreToken = useRef(0);
  const key = routeKey(route);
  const authStatus = useAuthStore((state) => state.status);
  const syncReady = useAuthStore((state) => state.syncReady);
  const profileReady = useAuthStore((state) => state.profileReady);
  const onboardingPending = useAuthStore((state) => state.user?.onboardingPending === true);
  const [authScreen, setAuthScreen] = useState<'landing' | 'login' | 'signup' | 'forgot'>('landing');
  // Only brand-new accounts (flagged in Firestore on their first sign-in)
  // see language + artist setup. Existing accounts and restored old sessions
  // never get the flag, so their login flow stays exactly the same.
  const gate: 'taste' | null = authStatus === 'signedIn' && onboardingPending ? 'taste' : null;
  const gateRef = useRef(false);
  gateRef.current = gate !== null || authStatus !== 'signedIn';

  useEffect(() => {
    const auth = useAuthStore.getState();
    clearRecommendationCache();
    if (auth.status === 'signedIn' && auth.user?.verified) void startCloudSync(auth.user);
    else stopCloudSync();
    return () => stopCloudSync();
  }, [authStatus]);

  useEffect(() => {
    void useUpdateStore.getState().check();
    const timer = window.setInterval(() => void useUpdateStore.getState().check(), 6 * 60 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') useUpdateStore.getState().resumePendingInstall();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!isAndroidShell) return;
    let cancelled = false;
    // Defer well past first paint and the first song tap. The native side has
    // already armed the cycle with fallback lines, so this only refreshes the
    // message pool with fresh releases and the listener's favourite artists.
    const run = () => {
      void (async () => {
        const messages = await buildDailyMessages().catch(() => undefined);
        if (cancelled || !messages) return;
        await window.auralis.app.scheduleDailyNotification(
          'Auralis',
          messages.morning.join('|'),
          messages.day.join('|'),
        );
      })();
    };
    const timer = window.setTimeout(run, 20_000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await useAppStore.getState().init();
      await useAuthStore.getState().init();
      if (!cancelled) usePlayerStore.getState().init();
    })();

    const unsubscribeNav = window.auralis.events.onNavigate((path) => {
      const nav = useNavStore.getState();
      if (path === '/home') nav.navigate({ page: 'home' });
      else if (path === '/library') nav.navigate({ page: 'library' });
      else if (path === '/search') nav.navigate({ page: 'search' });
      else if (path === '/explore') nav.navigate({ page: 'explore' });
      else if (path === '/downloads') nav.navigate({ page: 'downloads' });
      else if (path === '/liked') nav.navigate({ page: 'liked' });
      else if (path === '/recent') nav.navigate({ page: 'recent' });
      else if (path === '/settings') nav.navigate({ page: 'settings' });
    });

    const keyboard = (event: KeyboardEvent) => {
      const typing = Boolean(
        (event.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]'),
      );
      if (event.altKey && event.key === 'ArrowLeft' && !typing) {
        event.preventDefault();
        useNavStore.getState().back();
      } else if (event.altKey && event.key === 'ArrowRight' && !typing) {
        event.preventDefault();
        useNavStore.getState().forward();
      } else if ((event.ctrlKey || event.metaKey) && event.key === ',') {
        event.preventDefault();
        useNavStore.getState().navigate({ page: 'settings' });
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        const input = document.querySelector<HTMLInputElement>('.top-search input');
        input?.focus();
        input?.select();
      } else if (event.key === 'Escape') {
        useUiStore.getState().setQueueOpen(false);
        useUiStore.getState().setNowPlayingOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => keyboard(event);
    window.addEventListener('keydown', onKeyDown);

    // Android's system back button asks the renderer first. If there is no
    // in-app history left, the native shell moves the task to the background.
    const androidWindow = window as unknown as { __auralisAndroidBack?: () => boolean };
    androidWindow.__auralisAndroidBack = () => {
      if (gateRef.current) return true;
      const nav = useNavStore.getState();
      if (!nav.canBack()) return false;
      nav.back();
      return true;
    };

    return () => {
      cancelled = true;
      unsubscribeNav();
      window.removeEventListener('keydown', onKeyDown);
      delete androidWindow.__auralisAndroidBack;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const dismiss = (window as unknown as { __auralisDismissSplash?: () => void }).__auralisDismissSplash;
    dismiss?.();
  }, [ready]);

  useEffect(() => {
    if (!ready || startApplied.current) return;
    startApplied.current = true;
    const nav = useNavStore.getState();
    const untouched = nav.entries.length === 1 && nav.entries[0].page === 'home';
    if (untouched && startPage !== 'home') nav.reset({ page: startPage });
  }, [ready, startPage]);

  useEffect(() => {
    useUiStore.getState().setSidebarCollapsed(sidebarSetting);
  }, [sidebarSetting]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const player = usePlayerStore.getState();
      if (!player.sleepTimerEnd || Date.now() < player.sleepTimerEnd) return;
      const wasPlaying = player.playing;
      player.pause();
      player.clearSleepTimer();
      useUiStore.getState().toast(wasPlaying ? 'Sleep timer ended. Playback paused.' : 'Sleep timer ended.');
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Save the outgoing page's offset the instant the route changes. Waiting for
  // the scroll event is unreliable: the new page can shrink the scroller and
  // clamp the old offset before it is ever written to the store.
  useEffect(() => {
    const initial = useNavStore.getState();
    let previous = routeKey(initial.entries[initial.index] || { page: 'home' });
    return useNavStore.subscribe((state) => {
      const next = routeKey(state.entries[state.index] || { page: 'home' });
      if (next === previous) return;
      const node = scrollRef.current;
      if (node) useScrollStore.getState().setPosition(previous, node.scrollTop);
      previous = next;
    });
  }, []);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const saved = Math.max(0, useScrollStore.getState().positions[key] ?? 0);
    const token = ++restoreToken.current;
    const startedAt = performance.now();
    let lastHeight = -1;
    let lastChangeAt = startedAt;
    restoringScroll.current = true;

    const stop = () => {
      if (token === restoreToken.current) restoringScroll.current = false;
    };

    // The target page is usually still mounting its async content (Android
    // routinely shows a short skeleton for a moment), so its scroll height
    // grows after the first paint. Keep re-applying the saved offset until the
    // page has been tall enough for the saved position AND the height has
    // stayed unchanged for a quiet period. Never give up simply because a
    // skeleton stayed still for a few frames.
    const apply = () => {
      if (token !== restoreToken.current) return;
      const current = scrollRef.current;
      if (!current) return;
      const now = performance.now();
      if (current.scrollHeight !== lastHeight) {
        lastHeight = current.scrollHeight;
        lastChangeAt = now;
      }
      const max = Math.max(0, current.scrollHeight - current.clientHeight);
      if (max >= saved) {
        if (Math.abs(current.scrollTop - saved) > 1) current.scrollTop = saved;
      } else if (current.scrollTop > max) {
        current.scrollTop = max;
      }
      const aligned = max >= saved && Math.abs(current.scrollTop - saved) <= 1;
      const quiet = now - lastChangeAt >= 1200;
      if ((aligned && quiet) || now - startedAt >= 15000) {
        stop();
        return;
      }
      window.requestAnimationFrame(apply);
    };

    node.scrollTop = saved;
    window.requestAnimationFrame(apply);

    // If the user starts scrolling on their own, stop fighting them.
    const cancel = () => {
      if (token !== restoreToken.current) return;
      restoreToken.current += 1;
      restoringScroll.current = false;
    };
    node.addEventListener('touchstart', cancel, { passive: true });
    node.addEventListener('wheel', cancel, { passive: true });
    node.addEventListener('keydown', cancel);

    return () => {
      node.removeEventListener('touchstart', cancel);
      node.removeEventListener('wheel', cancel);
      node.removeEventListener('keydown', cancel);
      if (token === restoreToken.current) restoringScroll.current = false;
    };
  }, [key]);

  if (authStatus === 'checking') {
    return (
      <div className="app-shell is-onboarding">
        <Splash />
        <Toasts />
        <AppUpdateDialog />
      </div>
    );
  }

  if (authStatus === 'signedOut') {
    return (
      <div className="app-shell is-onboarding">
        {authScreen === 'landing' ? (
          <AuthLanding
            onLogin={() => setAuthScreen('login')}
            onSignup={() => setAuthScreen('signup')}
            onGoogle={() => void useAuthStore.getState().google()}
          />
        ) : (
          <AuthPage key={authScreen} initialMode={authScreen} onBack={() => setAuthScreen('landing')} />
        )}
        <Toasts />
        <AppUpdateDialog />
      </div>
    );
  }

  if (authStatus === 'unverified') {
    return (
      <div className="app-shell is-onboarding">
        <AuthPage />
        <Toasts />
        <AppUpdateDialog />
      </div>
    );
  }

  if (authStatus === 'signedIn' && (!syncReady || !profileReady)) {
    return (
      <div className="app-shell is-onboarding">
        <Splash />
        <Toasts />
        <AppUpdateDialog />
      </div>
    );
  }

  if (gate) {
    return (
      <div className="app-shell is-onboarding">
        <OnboardingPage />
        <DialogHost />
        <Toasts />
        <AppUpdateDialog />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TitleBar />
      {ready ? (
        <div className="app-body">
          <Sidebar />
          <div className="main-frame">
            <TopBar />
            <main
              className="content-scroll"
              ref={scrollRef}
              onScroll={(event) => {
                if (restoringScroll.current) return;
                useScrollStore.getState().setPosition(key, event.currentTarget.scrollTop);
              }}
            >
              <div className="route-stage" key={key}>
                <RouteView route={route} />
              </div>
              <div className="content-bottom-space" />
            </main>
          </div>
        </div>
      ) : (
        <Splash />
      )}
      {ready ? (
        <>
          <PlayerBar />
          <MobileNav />
          <QueuePanel />
          <NowPlaying />
        </>
      ) : null}
      <WelcomeOverlay />
      <DialogHost />
      <Toasts />
      <ContextMenu />
      <GlassyIntroDialog />
      {/* Also required here: signed-in users never see an onboarding branch,
          so without this the prompt mounts only while auth is still checking
          and vanishes as soon as the main shell appears. */}
      <AppUpdateDialog />
    </div>
  );
}
