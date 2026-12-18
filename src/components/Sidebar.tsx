import { useEffect, useMemo, useRef } from 'react';
import {
  Compass,
  Download,
  Home,
  LibraryBig,
  ListMusic,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Podcast,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react';
import type { EqSettings, LocalPlaylist } from '@shared/types';
import { useAppStore, useVisiblePlaylists } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { useUiStore } from '../stores/ui';
import { getAudioEnergy, getAudioSpectrum, usePlayerStore } from '../stores/player';
import { EQ_FREQUENCIES } from '../lib/eqPresets';
import { confirmDialog, toast } from '../stores/ui';
import { platformName } from '../lib/platform';
import { trackThumbnail } from '../lib/image';
import { playlistCoverArtwork } from '../lib/playlistCover';
import { Artwork, IconButton } from './primitives';
import { PlaylistCoverEditButton } from './PlaylistCoverEditButton';
import logo from '../assets/logo.png';

function NavItem({
  icon,
  label,
  active,
  collapsed,
  badge,
  className = '',
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  collapsed: boolean;
  badge?: number;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`sidebar-item ${active ? 'is-active' : ''} ${collapsed ? 'is-collapsed' : ''} ${className}`}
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

const BAR_COUNT = 22;
const MIN_BAR_FREQUENCY = 31;
const MAX_BAR_FREQUENCY = 16000;

/** Map the equalizer curve onto the visualizer's log-spaced bars. */
function visualizerWeights(eq: EqSettings): number[] {
  if (!eq.enabled) return Array(BAR_COUNT).fill(1);
  const weights: number[] = [];
  for (let bar = 0; bar < BAR_COUNT; bar++) {
    const frequency =
      MIN_BAR_FREQUENCY *
      Math.pow(MAX_BAR_FREQUENCY / MIN_BAR_FREQUENCY, bar / Math.max(1, BAR_COUNT - 1));

    let lower = 0;
    while (lower < EQ_FREQUENCIES.length - 2 && EQ_FREQUENCIES[lower + 1] <= frequency) lower += 1;
    const lowFrequency = EQ_FREQUENCIES[lower];
    const highFrequency = EQ_FREQUENCIES[Math.min(EQ_FREQUENCIES.length - 1, lower + 1)];
    const position = Math.max(
      0,
      Math.min(1, (Math.log(frequency) - Math.log(lowFrequency)) / (Math.log(highFrequency) - Math.log(lowFrequency))),
    );
    let gain =
      (eq.bands[lower] || 0) + (((eq.bands[lower + 1] || 0) - (eq.bands[lower] || 0)) * position);

    // The separate bass shelf sits around 80 Hz and is part of the EQ too.
    if (eq.bassBoost) {
      const octaves = Math.log2(frequency / 80);
      gain += eq.bassBoost * Math.exp(-Math.pow(octaves / 1.35, 2));
    }

    // Keep the effect readable but strong enough that switching from Bass
    // boost to Treble boost visibly reshapes the strip.
    weights.push(Math.max(0.4, Math.min(2, Math.pow(2, gain / 15))));
  }
  return weights;
}

function paintStaticBars(bars: HTMLElement[], weights: number[]) {
  bars.forEach((bar, index) => {
    bar.style.transform = `scaleY(${Math.min(1, 0.55 * (weights[index] || 1)).toFixed(3)})`;
  });
}

function SidebarVisualizer() {
  const barsRef = useRef<HTMLDivElement>(null);
  const currentId = usePlayerStore((state) => state.current?.id);
  // Follow the actual play/pause state only. Tying this to `loading` froze the
  // strip on every song switch while the stream was being prepared.
  const live = usePlayerStore((state) => Boolean(state.current && state.playing && !state.ended));
  const eq = useAppStore((state) => state.settings.eq);
  const weights = useMemo(() => visualizerWeights(eq), [eq]);
  const weightsRef = useRef(weights);
  weightsRef.current = weights;

  // Keep the resting bars shaped like the current preset too, so switching
  // Bass boost / Vocal / Treble boost is visible even while paused.
  useEffect(() => {
    if (live) return;
    const bars = Array.from(barsRef.current?.querySelectorAll<HTMLElement>('.sidebar-visualizer-bar') || []);
    if (bars.length) paintStaticBars(bars, weights);
  }, [weights, live]);

  useEffect(() => {
    const host = barsRef.current;
    if (!host) return;
    const root = host.closest<HTMLElement>('.sidebar-visualizer');
    if (!root) return;

    const bars = Array.from(host.querySelectorAll<HTMLElement>('.sidebar-visualizer-bar'));
    if (!bars.length) return;

    const reset = () => {
      root.classList.remove('is-live');
      paintStaticBars(bars, weightsRef.current);
    };

    if (!live || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      reset();
      return;
    }

    root.classList.add('is-live');
    let raf = 0;
    let lastFrame = 0;
    const levels = new Float32Array(bars.length);
    for (let i = 0; i < bars.length; i++) levels[i] = 0.12;
    const phases = bars.map((_, i) => (i * 0.354) % (Math.PI * 2));

    const tick = (now: number) => {
      // Do not keep a compositor loop alive while the window is hidden.
      if (document.hidden) {
        raf = 0;
        return;
      }
      raf = window.requestAnimationFrame(tick);
      // ~22 fps is plenty for a 68px decorative strip. The goal is to keep the
      // main thread free for sidebar clicks and page transitions.
      if (now - lastFrame < 45) return;
      lastFrame = now;

      const spectrum = getAudioSpectrum();
      const energy = getAudioEnergy();
      const beat = Math.max(0, Math.min(1, (energy - 0.02) / 0.35));
      // An analyser that exists but has no signal yet (graph just built, or a
      // silent intro) must not freeze the strip — fall back to a light
      // playback-state pulse until real frequency data arrives.
      const useAnalyser = Boolean(spectrum && spectrum.length > 0 && spectrum.some((value) => value > 0));
      const beatPulse = useAnalyser ? beat : 0.5 + 0.5 * Math.sin(now * 0.012);

      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        let target: number;
        if (useAnalyser && spectrum) {
          const spectrumDense = spectrum as Uint8Array<ArrayBuffer>;
          const progress = i / Math.max(1, bars.length - 1);
          const shaped = Math.pow(progress * 1.05, 1.15);
          const binRaw = shaped * (spectrumDense.length - 8) + 2;
          const bin = Math.max(0, Math.min(spectrumDense.length - 1, Math.floor(binRaw)));
          let peak = spectrumDense[bin];
          for (let k = 1; k <= 2; k++) {
            const next = Math.min(spectrumDense.length - 1, bin + k);
            if (spectrumDense[next] > peak) peak = spectrumDense[next];
          }
          const raw = peak / 255;
          const isLowBar = i < 8;
          const punch = isLowBar ? 0.45 + beat * 0.55 : 0.35 + beat * 0.25;
          const eqWeight = weightsRef.current[i] || 1;
          const shapedTarget = Math.min(1, (0.08 + Math.min(0.95, (raw * 0.92 + beat * 0.12) * punch * 1.15)) * eqWeight);
          // Boosted bands get a small visible floor so a preset switch still
          // reads during sparse parts of a track.
          const eqFloor = 0.08 + Math.max(0, eqWeight - 1) * 0.32 * (0.72 + 0.28 * beatPulse);
          target = Math.max(shapedTarget, eqFloor);
        } else {
          const eqWeight = weightsRef.current[i] || 1;
          target = (0.12 + (0.35 + 0.45 * beatPulse) * Math.abs(Math.sin(now * 0.003458 + phases[i]))) * eqWeight;
        }

        const current = levels[i];
        const attack = 0.65;
        const release = 0.14;
        const next = target > current
          ? current + (target - current) * attack
          : current + (target - current) * release;
        levels[i] = Math.max(0.07, Math.min(1, next));
        // One transform write per bar per tick. Opacity is handled by CSS so
        // the visualizer cannot compete with navigation for style recalc.
        bar.style.transform = `scaleY(${levels[i].toFixed(3)})`;
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !raf) raf = window.requestAnimationFrame(tick);
    };

    document.addEventListener('visibilitychange', onVisibility);
    raf = window.requestAnimationFrame(tick);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.cancelAnimationFrame(raf);
      reset();
    };
  }, [live, currentId]);

  return (
    <div className="sidebar-visualizer" aria-hidden="true">
      <div ref={barsRef} className="sidebar-visualizer-bars">
        {Array.from({ length: BAR_COUNT }, (_, index) => {
          const height = 26 + ((index * 41 + 13) % 66);
          return (
            <span
              key={index}
              className="sidebar-visualizer-bar"
              style={{ '--bar-height': `${height}%` } as React.CSSProperties}
            />
          );
        })}
      </div>
    </div>
  );
}

export function Sidebar() {
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const setCollapsed = useUiStore((state) => state.setSidebarCollapsed);
  const navigate = useNavStore((state) => state.navigate);
  const prefetchRoute = useNavStore((state) => state.prefetch);
  const route = useNavStore((state) => state.entries[state.index]);
  const library = useAppStore((state) => state.library);
  const visiblePlaylists = useVisiblePlaylists();
  const updateSettings = useAppStore((state) => state.updateSettings);
  const openDialog = useUiStore((state) => state.openDialog);
  const openMenu = useUiStore((state) => state.openMenu);
  const deletePlaylist = useAppStore((state) => state.deletePlaylist);
  const prefetchTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(prefetchTimer.current), []);

  const schedulePrefetch = (id: string) => {
    window.clearTimeout(prefetchTimer.current);
    prefetchTimer.current = window.setTimeout(() => prefetchRoute({ page: 'local', id }), 70);
  };

  const cancelPrefetch = () => window.clearTimeout(prefetchTimer.current);

  const toggleCollapsed = () => {
    setCollapsed(!collapsed);
    void updateSettings({ sidebarCollapsed: !collapsed });
  };

  const openPlaylistMenu = (event: React.MouseEvent, playlist: LocalPlaylist) => {
    event.preventDefault();
    openMenu(event.clientX, event.clientY, [
      { label: 'Open playlist', icon: ListMusic, onClick: () => navigate({ page: 'local', id: playlist.id }) },
      { label: 'Rename', icon: Pencil, onClick: () => openDialog({ type: 'rename-playlist', playlist }) },
      { separator: true },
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
              if (route.page === 'local' && route.id === playlist.id) navigate({ page: 'library' });
              toast('Playlist deleted.', 'success');
            },
          }),
      },
    ]);
  };

  return (
    <aside className={`sidebar ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="sidebar-brand" title="Auralis">
        <span className="sidebar-brand-mark">
          <img src={logo} alt="Auralis" className="sidebar-brand-logo" />
        </span>
        <span className="sidebar-brand-copy">
          <span className="sidebar-brand-name">Auralis</span>
          <span className="sidebar-brand-sub">Music</span>
        </span>
        <button
          type="button"
          className="sidebar-brand-toggle"
          onClick={toggleCollapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>
      <div className="sidebar-top">
        <nav className="sidebar-section">
          <NavItem
            icon={<Home size={18} />}
            label="Home"
            collapsed={collapsed}
            active={route.page === 'home'}
            onClick={() => navigate({ page: 'home' })}
          />
          <NavItem
            icon={<Compass size={18} />}
            label="Explore"
            collapsed={collapsed}
            active={route.page === 'explore'}
            onClick={() => navigate({ page: 'explore' })}
          />
          <NavItem
            icon={<Podcast size={18} />}
            label="Podcasts"
            collapsed={collapsed}
            active={route.page === 'podcasts'}
            onClick={() => navigate({ page: 'podcasts' })}
          />
        </nav>

        <nav className="sidebar-section">
          {!collapsed ? <span className="sidebar-section-title">Collection</span> : null}
          <NavItem
            icon={<Download size={18} />}
            label="Downloads"
            collapsed={collapsed}
            active={route.page === 'vault'}
            className="nav-downloads"
            onClick={() => navigate({ page: 'vault' })}
          />
          <NavItem
            icon={<LibraryBig size={18} />}
            label="Library"
            collapsed={collapsed}
            active={route.page === 'library'}
            onClick={() => navigate({ page: 'library' })}
          />
        </nav>
      </div>

      {!collapsed ? (
        <div className="sidebar-playlists">
          <div className="sidebar-section-title playlist-title-row">
            <span>Playlists</span>
            <IconButton
              label="Create playlist"
              size="xs"
              onClick={() => openDialog({ type: 'create-playlist' })}
            >
              <Plus size={16} />
            </IconButton>
          </div>
          <div className="playlist-scroll">
            {visiblePlaylists.length ? (
              visiblePlaylists.map((playlist) => (
                <div className="sidebar-playlist-wrap" key={playlist.id}>
                  <button
                    type="button"
                    className={`sidebar-playlist ${route.page === 'local' && route.id === playlist.id ? 'is-active' : ''}`}
                    onClick={() => navigate({ page: 'local', id: playlist.id })}
                    onPointerEnter={() => schedulePrefetch(playlist.id)}
                    onPointerLeave={cancelPrefetch}
                    onPointerDown={() => {
                      cancelPrefetch();
                      prefetchRoute({ page: 'local', id: playlist.id });
                    }}
                    onFocus={() => prefetchRoute({ page: 'local', id: playlist.id })}
                    onContextMenu={(event) => openPlaylistMenu(event, playlist)}
                    title={playlist.name}
                  >
                    <Artwork
                      src={playlistCoverArtwork(playlist)}
                      alt={playlist.name}
                      className="sidebar-playlist-art"
                    />
                    <span className="sidebar-playlist-text">
                      <span className="sidebar-playlist-name">{playlist.name}</span>
                      <span className="sidebar-playlist-meta">
                        {playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'}
                      </span>
                    </span>
                  </button>
                  <PlaylistCoverEditButton
                    playlistId={playlist.id}
                    name={playlist.name}
                    kind="local"
                    className="sidebar-playlist-cover-edit"
                  />
                </div>
              ))
            ) : (
              <button type="button" className="sidebar-create-card" onClick={() => openDialog({ type: 'create-playlist' })}>
                <span className="sidebar-create-icon">
                  <Plus size={18} />
                </span>
                <span>
                  <strong>Create your first playlist</strong>
                  <span>It only takes a moment</span>
                </span>
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div className="sidebar-footer">
        <div className="sidebar-footer-row">
          <button
            type="button"
            className={`sidebar-settings ${route.page === 'settings' ? 'is-active' : ''}`}
            onClick={() => navigate({ page: 'settings' })}
            title="Settings"
          >
            <Settings size={16} />
            {!collapsed ? <span>Settings</span> : null}
          </button>
        </div>
        {!collapsed ? (
          <div className="sidebar-signature">
            <img src={logo} alt="" className="sidebar-signature-logo" />
            <span>Auralis for {platformName()}</span>
          </div>
        ) : null}
      </div>

      <SidebarVisualizer />
    </aside>
  );
}
