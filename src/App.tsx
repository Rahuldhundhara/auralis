import {
  Component,
  memo,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { LocalPlaylist, PersonalizationPreferences } from '@shared/types';
import type { Route } from './stores/nav';
import { useNavStore } from './stores/nav';
import { useAppStore } from './stores/app';
import { usePlayerStore } from './stores/player';
import { useUiStore } from './stores/ui';
import { Button, ContextMenu, Toasts, useScrollStore } from './components/primitives';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { PlayerBar } from './components/PlayerBar';
import { NowPlaying } from './components/NowPlaying';
import { DialogHost } from './components/Dialogs';
import { WelcomeOverlay } from './components/WelcomeOverlay';
import { Splash } from './components/Splash';
import { HomePage } from './pages/Home';
import { ExplorePage } from './pages/Explore';
import { PodcastsPage } from './pages/Podcasts';
import { Onboarding } from './components/Onboarding';
import { SearchPage } from './pages/Search';
import { DetailPage } from './pages/Detail';
import { LibraryPage } from './pages/Library';
import { LikedPage } from './pages/Liked';
import { VaultPage } from './pages/Vault';
import { LocalPlaylistPage } from './pages/LocalPlaylist';
import { SettingsPage } from './pages/Settings';
import { AuthPage } from './pages/Auth';
import { useAuthStore } from './stores/auth';
import { cloudPlaylistToLocal, useCloudStore } from './stores/cloud';
import { UpdateGate } from './components/UpdateGate';
import { useUpdateStore } from './stores/update';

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

const RouteView = memo(function RouteView({ route }: { route: Route }) {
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
    case 'podcasts':
      return <PodcastsPage />;
    case 'browse':
      return <DetailPage kind="browse" id={route.id} params={route.params} title={route.title} />;
    case 'library':
      return <LibraryPage tab={route.tab} />;
    case 'liked':
      return <LikedPage />;
    case 'vault':
      return <VaultPage />;
    case 'local':
      return <LocalPlaylistPage id={route.id} />;
    case 'settings':
      return <SettingsPage tab={route.tab} />;
    default:
      return <HomePage />;
  }
});

function routeKey(route: Route): string {
  return JSON.stringify(route);
}

/**
 * Top-level destinations are kept mounted once visited. Previously every
 * navigation changed the route-stage key, which destroyed the current page,
 * aborted its requests and re-fetched the same shelves when the user came
 * back. Keeping these pages alive makes repeat navigation instant and also
 * preserves their scroll/player context.
 *
 * Local playlists are cached per id (with an MRU cap) for the same reason:
 * re-mounting a 50+ row track list on every sidebar click was the main source
 * of the sluggish playlist switching.
 */
const KEEP_ALIVE_PAGES = new Set<Route['page']>([
  'home',
  'explore',
  'search',
  'podcasts',
  'library',
  'liked',
  'vault',
  'settings',
]);
const LOCAL_PLAYLIST_CACHE_LIMIT = 6;

function cacheKeyForRoute(route: Route): string {
  if (route.page === 'local') return `local:${route.id}`;
  return KEEP_ALIVE_PAGES.has(route.page) ? route.page : '';
}

function isKeepAliveRoute(route: Route): boolean {
  return Boolean(cacheKeyForRoute(route));
}

function rememberRoute(
  current: Record<string, Route>,
  route: Route,
  protectedKey?: string,
): Record<string, Route> {
  const cacheKey = cacheKeyForRoute(route);
  if (!cacheKey) return current;
  const previous = current[cacheKey];
  if (previous && routeKey(previous) === routeKey(route)) return current;

  const next = { ...current };
  if (cacheKey.startsWith('local:') && next[cacheKey]) {
    // Refresh insertion order so the least-recently-used playlist is evicted.
    delete next[cacheKey];
  }
  next[cacheKey] = route;

  if (cacheKey.startsWith('local:')) {
    const localKeys = Object.keys(next).filter((key) => key.startsWith('local:'));
    while (localKeys.length > LOCAL_PLAYLIST_CACHE_LIMIT) {
      const oldestIndex = localKeys.findIndex(
        (key) => key !== cacheKey && key !== protectedKey,
      );
      if (oldestIndex < 0) break;
      const [oldest] = localKeys.splice(oldestIndex, 1);
      delete next[oldest];
    }
  }
  return next;
}

/* ------------------------------------------------------------------ */
/* App shell                                                           */
/* ------------------------------------------------------------------ */

function freshPersonalization(): PersonalizationPreferences {
  return {
    onboardingCompleted: false,
    preferredLanguages: [],
    preferredGenres: [],
    favoriteArtists: [],
    uiLanguage: 'en',
  };
}

function samePersonalization(a: PersonalizationPreferences, b: PersonalizationPreferences): boolean {
  return (
    a.onboardingCompleted === b.onboardingCompleted &&
    a.uiLanguage === b.uiLanguage &&
    a.preferredLanguages.length === b.preferredLanguages.length &&
    a.preferredLanguages.every((code, index) => code === b.preferredLanguages[index]) &&
    a.preferredGenres.length === b.preferredGenres.length &&
    a.preferredGenres.every((genre, index) => genre === b.preferredGenres[index]) &&
    a.favoriteArtists.length === b.favoriteArtists.length &&
    a.favoriteArtists.every((artist, index) => (
      artist.id === b.favoriteArtists[index]?.id &&
      artist.name === b.favoriteArtists[index]?.name &&
      (artist.thumbnail || '') === (b.favoriteArtists[index]?.thumbnail || '')
    ))
  );
}

export default function App() {
  const ready = useAppStore((state) => state.ready);
  const startPage = useAppStore((state) => state.settings.startPage);
  const sidebarSetting = useAppStore((state) => state.settings.sidebarCollapsed);
  const entries = useNavStore((state) => state.entries);
  const index = useNavStore((state) => state.index);
  const prefetchedRoutes = useNavStore((state) => state.prefetchedRoutes);
  const route = entries[index] || { page: 'home' as const };
  // Keep the sidebar/topbar highlight urgent while heavy pages mount in a
  // deferred render. Local playlists are cached, so showing them immediately
  // avoids the old "click, wait, then content catches up" feeling.
  const deferredRoute = useDeferredValue(route);
  const contentRoute =
    route.page === 'local' || deferredRoute.page === 'local' ? route : deferredRoute;
  const key = routeKey(contentRoute);
  const activeViewKey = cacheKeyForRoute(contentRoute) || `@${key}`;
  const [mountedRoutes, setMountedRoutes] = useState<Record<string, Route>>(() => {
    const initialKey = cacheKeyForRoute(contentRoute);
    return initialKey ? { [initialKey]: contentRoute } : {};
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const pendingScroll = useRef<{ key: string; top: number }>({ key, top: 0 });
  const startApplied = useRef(false);
  const [splashDone, setSplashDone] = useState(false);
  const localPersonalization = useAppStore((state) => state.settings.personalization);
  const localPersonalizationOwner = useAppStore((state) => state.settings.personalizationOwnerUid) || '';
  const cloudPersonalization = useCloudStore((state) => state.personalization);
  const cloudPersonalizationLoaded = useCloudStore((state) => state.personalizationLoaded);
  const cloudPersonalizationUnavailable = useCloudStore(
    (state) => state.personalizationUnavailable,
  );
  const cloudPendingWelcome = useCloudStore((state) => state.newUserWelcomePending);
  const cloudWelcomeShown = useCloudStore((state) => state.newUserWelcomeShown);
  const cloudUid = useCloudStore((state) => state.uid);
  const cloudPlaylists = useCloudStore((state) => state.playlists);
  const cloudPlaylistsLoaded = useCloudStore((state) => state.playlistsLoaded);
  const onboardingOpen = useUiStore((state) => state.onboardingOpen);
  const authInitializing = useAuthStore((state) => state.initializing);
  const authUser = useAuthStore((state) => state.user);
  const authProfile = useAuthStore((state) => state.profile);
  const authConfigured = useAuthStore((state) => state.configured);
  const returningWelcomePending = useAuthStore((state) => state.returningWelcomePending);
  const subscribeAuth = useAuthStore((state) => state.subscribe);
  const authUid = authUser?.uid || '';
  const localOnboardingCompleted = localPersonalization.onboardingCompleted;
  // Only preferences owned by the signed-in account count as that account's
  // local mirror. An ownerless/previous-account cache never proves onboarding.
  const localOwnedByUser = Boolean(authUid) && localPersonalizationOwner === authUid;
  const localCompletedForUser = localOnboardingCompleted && localOwnedByUser;
  const cloudCompletedForUser = Boolean(cloudPersonalization?.onboardingCompleted);
  const offlineLocalFallback =
    cloudPersonalizationLoaded &&
    cloudPersonalizationUnavailable &&
    localCompletedForUser;
  const onboardingCompleted = cloudCompletedForUser || offlineLocalFallback;
  // Wait for the account's authoritative Firestore snapshot before choosing
  // between onboarding and Home, so a network/cache delay can never skip a new
  // account's onboarding or flash it for a returning account.
  const preferencesReady = Boolean(authUser) && cloudPersonalizationLoaded;
  const postSplash = ready && splashDone;
  const cloudPreferencesMirrored =
    cloudCompletedForUser &&
    localCompletedForUser &&
    (!cloudPersonalization || samePersonalization(localPersonalization, cloudPersonalization));
  const showApp =
    postSplash &&
    Boolean(authUser) &&
    !returningWelcomePending &&
    (cloudPreferencesMirrored || offlineLocalFallback);
  const showOnboarding =
    postSplash &&
    Boolean(authUser) &&
    preferencesReady &&
    !onboardingCompleted &&
    !cloudPersonalizationUnavailable;
  const waitingForAccountData = postSplash && Boolean(authUser) && !showApp && !showOnboarding;

  useEffect(() => subscribeAuth(), [subscribeAuth]);

  useEffect(() => {
    // Subscriptions are account-scoped, not profile-object-scoped. Re-running
    // this effect for a refreshed User object tears down and rebuilds every
    // Firestore listener, which can leave the new listener on a cache-only
    // snapshot and strand the app on the splash screen.
    useCloudStore.getState().subscribe(authUser);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUid]);

  // Keep the on-device preference cache tied to the signed-in account.
  // A returning user's Firestore preferences win; otherwise this account's
  // own local cache is reused and pushed back if a previous sync failed.
  useEffect(() => {
    if (!authUid || !cloudPersonalizationLoaded) return;
    const state = useAppStore.getState();
    const current = state.settings.personalization;
    const owner = state.settings.personalizationOwnerUid || '';
    const belongsToUser = owner === authUid;
    if (cloudPersonalization?.onboardingCompleted) {
      if (owner !== authUid || !belongsToUser || !samePersonalization(current, cloudPersonalization)) {
        void state
          .updateSettings({ personalization: cloudPersonalization, personalizationOwnerUid: authUid })
          .catch(() => {});
      }
      return;
    }
    if (cloudPersonalizationUnavailable && belongsToUser && current.onboardingCompleted) {
      // Offline/cache-only session: continue with this account's own local
      // mirror. Do not write an unconfirmed completion flag back as authority.
      return;
    }
    // Authoritative account document says onboarding is incomplete (or the
    // account document does not exist yet): reset any previous account's
    // cached preferences and start this account with a clean slate.
    const alreadyFresh =
      belongsToUser &&
      !current.onboardingCompleted &&
      current.preferredLanguages.length === 0 &&
      current.preferredGenres.length === 0 &&
      current.favoriteArtists.length === 0 &&
      current.uiLanguage === 'en';
    if (!alreadyFresh) {
      void state
        .updateSettings({ personalization: freshPersonalization(), personalizationOwnerUid: authUid })
        .catch(() => {});
    }
  }, [
    authUid,
    cloudPersonalization,
    cloudPersonalizationLoaded,
    cloudPersonalizationUnavailable,
  ]);

  // Hydrate the local playlist cache from authoritative cloud metadata
  // (including custom covers and songs) after sign-in, account switches and
  // fresh installations. Newer local rows win until their queued sync lands.
  useEffect(() => {
    if (!authUid || cloudUid !== authUid || !cloudPlaylistsLoaded) return;
    const incoming: LocalPlaylist[] = cloudPlaylists
      .filter((playlist) => playlist.kind === 'local' && playlist.songsLoaded)
      .map((playlist) => cloudPlaylistToLocal(playlist, authUid));
    if (!incoming.length) return;
    let cancelled = false;
    window.auralis.library
      .mergeCloudPlaylists(incoming)
      .then((library) => {
        if (!cancelled) useAppStore.setState({ library });
      })
      .catch((error) => console.warn('[playlists] cloud hydration failed:', error));
    return () => {
      cancelled = true;
    };
  }, [authUid, cloudUid, cloudPlaylists, cloudPlaylistsLoaded]);

  // One-time new-account celebration. The Firestore pending/ack fields are
  // authoritative across devices; the per-uid local key protects against a
  // network retry repeating the animation on this device before ack lands.
  // Layout effect ensures the burst is mounted before Home's first paint.
  useLayoutEffect(() => {
    if (
      !showApp ||
      !authUid ||
      !cloudPendingWelcome ||
      cloudWelcomeShown ||
      cloudPersonalizationUnavailable
    ) {
      return;
    }
    const cloud = useCloudStore.getState();
    const localKey = `auralis.newUserWelcomeShown.${authUid}`;
    try {
      if (localStorage.getItem(localKey) === '1') {
        void cloud.acknowledgeNewUserWelcome().catch(() => {});
        return;
      }
      localStorage.setItem(localKey, '1');
    } catch {}
    const name =
      authProfile?.name?.trim() ||
      authUser?.displayName?.trim() ||
      authUser?.email?.split('@')[0] ||
      'Music Lover';
    useUiStore.getState().showWelcome({ kind: 'new-user', name, uid: authUid });
    void cloud.acknowledgeNewUserWelcome().catch(() => {});
  }, [
    showApp,
    authUid,
    cloudPendingWelcome,
    cloudWelcomeShown,
    cloudPersonalizationUnavailable,
    authProfile?.name,
    authUser,
  ]);

  // Account switch hygiene: stop playback when the account goes away, and
  // adopt any legacy local library rows into the account that signs in.
  const previousUidRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = authUser?.uid || null;
    const previous = previousUidRef.current;
    if (previous && !uid) {
      try {
        usePlayerStore.getState().stop();
      } catch {}
      try {
        localStorage.removeItem('auralis.player.v1');
      } catch {}
    }
    if (uid && uid !== previous) {
      void useAppStore.getState().migrateLocalLikes(uid).catch(() => {});
      void window.auralis.library
        .adoptPlaylists(uid)
        .then((library) => useAppStore.setState({ library }))
        .catch(() => {});
    }
    if (uid !== previous) {
      // Never keep another account's cached playlist pages in memory.
      setMountedRoutes((current) => {
        let changed = false;
        const next = { ...current };
        for (const cacheKey of Object.keys(next)) {
          if (!cacheKey.startsWith('local:')) continue;
          delete next[cacheKey];
          changed = true;
        }
        return changed ? next : current;
      });
      useNavStore.getState().clearPrefetched();
    }
    previousUidRef.current = uid;
  }, [authUser]);

  useEffect(() => {
    // Check before the user reaches the app shell (including signed-out and
    // onboarding screens) so older downloaded copies ask to update first.
    if (postSplash) void useUpdateStore.getState().checkOnLaunch();
  }, [postSplash]);

  // Warm the sidebar destinations one by one after the shell is visible.
  // Hidden keep-alive pages run their data effects without being painted, so
  // the first click on Explore/Library/Podcasts is already fully mounted
  // instead of mounting a heavy page while the user waits.
  useEffect(() => {
    if (!showApp) return;
    const queue: Route[] = [
      { page: 'explore' },
      { page: 'library' },
      { page: 'podcasts' },
      { page: 'vault' },
      { page: 'settings' },
    ];
    let cancelled = false;
    let cursor = 0;
    let timer = 0;
    const warm = () => {
      if (cancelled || cursor >= queue.length) return;
      const next = queue[cursor++];
      setMountedRoutes((current) => rememberRoute(current, next));
      timer = window.setTimeout(warm, 700);
    };
    timer = window.setTimeout(warm, 1100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showApp]);

  useEffect(() => {
    if (!isKeepAliveRoute(contentRoute)) return;
    setMountedRoutes((current) => rememberRoute(current, contentRoute, activeViewKey));
  }, [key, contentRoute, activeViewKey]);

  // Sidebar playlist rows ask for their page on hover/focus. Mounting the
  // hidden page before the click makes even the first visit feel instant.
  useEffect(() => {
    if (!showApp || !prefetchedRoutes.length) return;
    setMountedRoutes((current) =>
      prefetchedRoutes.reduce(
        (next, prefetched) => rememberRoute(next, prefetched, activeViewKey),
        current,
      ),
    );
  }, [prefetchedRoutes, showApp, activeViewKey]);

  useEffect(() => {
    // Let the quick cold-start reveal finish before the library appears. The
    // app keeps loading behind the splash, so this is a short floor only.
    const timer = window.setTimeout(() => setSplashDone(true), 850);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await useAppStore.getState().init();
      if (!cancelled) usePlayerStore.getState().init();
    })();

    const unsubscribeNav = window.auralis.events.onNavigate((path) => {
      const nav = useNavStore.getState();
      if (path === '/home') nav.navigate({ page: 'home' });
      else if (path === '/library') nav.navigate({ page: 'library' });
      else if (path === '/search') nav.navigate({ page: 'search' });
      else if (path === '/explore') nav.navigate({ page: 'explore' });
      else if (path === '/downloads' || path === '/constellations' || path === '/vault') nav.navigate({ page: 'vault' });
      else if (path === '/liked') nav.navigate({ page: 'liked' });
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
        useUiStore.getState().setNowPlayingOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => keyboard(event);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      unsubscribeNav();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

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

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const saved = useScrollStore.getState().positions[key] ?? 0;
    node.scrollTop = saved;
    if (!saved) return;
    // Correct once after paint only if the browser clamped the restore while
    // the route was still mounting. A second timed assignment used to yank the
    // viewport back 90ms later if the user had already started scrolling.
    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current && Math.abs(scrollRef.current.scrollTop - saved) > 1) {
        scrollRef.current.scrollTop = saved;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [key]);

  useEffect(
    () => () => {
      if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
      const pending = pendingScroll.current;
      if (pending.key) useScrollStore.getState().setPosition(pending.key, pending.top);
    },
    [],
  );

  const displayedRoutes =
    isKeepAliveRoute(contentRoute) && !mountedRoutes[activeViewKey]
      ? { ...mountedRoutes, [activeViewKey]: contentRoute }
      : mountedRoutes;

  return (
    <div className="app-shell">
      <TitleBar />
      {authInitializing || !postSplash ? (
        <Splash />
      ) : !authConfigured || !authUser ? (
        <AuthPage />
      ) : showApp ? (
        <div className="app-body">
          <Sidebar />
          <div className="main-frame">
            <TopBar />
            <main
              className="content-scroll"
              ref={scrollRef}
              onScroll={(event) => {
                // Persist the restore point at most once per frame. Writing on
                // every scroll event allocated a new store object dozens of
                // times a second while the user was scrolling.
                pendingScroll.current = { key, top: event.currentTarget.scrollTop };
                if (scrollFrame.current !== null) return;
                scrollFrame.current = window.requestAnimationFrame(() => {
                  scrollFrame.current = null;
                  const pending = pendingScroll.current;
                  useScrollStore.getState().setPosition(pending.key, pending.top);
                });
              }}
            >
              <div className="route-stage">
                {Object.entries(displayedRoutes).map(([page, cachedRoute]) => {
                  const active = page === activeViewKey;
                  // Reuse the cached route object when it is semantically the
                  // same. That keeps RouteView memoized and avoids re-rendering
                  // a large playlist just because the sidebar active row moved.
                  const viewRoute =
                    active && routeKey(cachedRoute) !== key ? contentRoute : cachedRoute;
                  return (
                    <div key={page} className="route-page" hidden={!active}>
                      <RouteView route={viewRoute} />
                    </div>
                  );
                })}
                {isKeepAliveRoute(contentRoute) ? null : (
                  <div key={activeViewKey} className="route-page">
                    <RouteView route={contentRoute} />
                  </div>
                )}
              </div>
              <div className="content-bottom-space" />
            </main>
          </div>
        </div>
      ) : showOnboarding ? (
        <Onboarding
          key={authUid}
          onComplete={() => useUiStore.getState().closeOnboarding()}
          editing={onboardingCompleted}
        />
      ) : waitingForAccountData ? (
        <Splash />
      ) : preferencesReady && !onboardingCompleted ? (
        <Splash />
      ) : (
        <Splash />
      )}
      {showApp && onboardingOpen ? (
        <Onboarding onComplete={() => useUiStore.getState().closeOnboarding()} editing />
      ) : null}
      {showApp ? (
        <>
          <PlayerBar />
          <NowPlaying />
        </>
      ) : null}
      <DialogHost />
      <UpdateGate />
      <WelcomeOverlay />
      <Toasts />
      <ContextMenu />
    </div>
  );
}
