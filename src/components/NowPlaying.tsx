import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CheckCircle2, ChevronLeft, Download, Heart, ListMusic, MicVocal } from 'lucide-react';
import { downloadForTrack, useAppStore, useEffectiveLiked } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useUiStore } from '../stores/ui';
import { downloadTrackAction, toggleLikeTrack } from '../lib/actions';
import { Artwork, IconButton } from './primitives';
import { displayArtwork, trackThumbnail } from '../lib/image';
import { atmospherePalette, extractPalette, type ArtPalette } from '../lib/artColor';
import { SeekBar, TransportControls, VolumeControl } from './PlayerBar';
import { LyricsPanel } from './LyricsPanel';
import { QueuePanel } from './QueuePanel';

export function NowPlaying() {
  const open = useUiStore((state) => state.nowPlayingOpen);
  const setOpen = useUiStore((state) => state.setNowPlayingOpen);
  const tab = useUiStore((state) => state.nowPlayingTab);
  const setTab = useUiStore((state) => state.setNowPlayingTab);
  const current = usePlayerStore((state) => state.current);
  const upcomingCount = usePlayerStore((state) => Math.max(0, state.queue.length - state.index - 1));
  const likedTracks = useEffectiveLiked();
  const liked = likedTracks.some((item) => item?.id === current?.id);
  const downloads = useAppStore((state) => state.library.downloads);
  const downloaded = current ? downloadForTrack(downloads, current.id) : undefined;
  const navigate = useNavStore((state) => state.navigate);
  const [artLoaded, setArtLoaded] = useState(false);
  const swipeStart = useRef<number | null>(null);
  const [artPalette, setArtPalette] = useState<ArtPalette | null>(null);
  const currentArt = trackThumbnail(current);

  // The lyrics backdrop follows the poster instead of showing a stretched,
  // blurred copy of the artwork. Keep the last palette while a new cover is
  // loading so a track change never flashes the fallback green.
  useEffect(() => {
    if (!currentArt) return;
    let alive = true;
    let attempts = 0;
    let retryTimer: number | undefined;
    const loadPalette = () => {
      extractPalette(currentArt).then((next) => {
        if (!alive) return;
        if (next) {
          setArtPalette(next);
          return;
        }
        // A transient CDN failure must not leave this track stuck on the
        // previous cover's (or fallback green) atmosphere for the whole song.
        attempts += 1;
        if (attempts < 4) {
          retryTimer = window.setTimeout(loadPalette, attempts * 2200);
        }
      });
    };
    loadPalette();
    return () => {
      alive = false;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [current?.id, currentArt]);

  const atmosphere = useMemo(
    () => atmospherePalette(artPalette?.primary ?? { r: 16, g: 185, b: 129 }),
    [artPalette],
  );
  const paletteStyle = {
    '--np-main-rgb': `${atmosphere.primary.r}, ${atmosphere.primary.g}, ${atmosphere.primary.b}`,
    '--np-deep-rgb': `${atmosphere.secondary.r}, ${atmosphere.secondary.g}, ${atmosphere.secondary.b}`,
    '--np-glow-rgb': `${atmosphere.accent.r}, ${atmosphere.accent.g}, ${atmosphere.accent.b}`,
  } as CSSProperties;

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, setOpen]);

  // The thumbnail identity (not just the id) also drives the fade so a
  // hydrated cover never leaves the panel stuck on the old one.
  useEffect(() => {
    setArtLoaded(false);
  }, [current?.id, currentArt]);

  if (!open || !current) return null;

  return (
    <div className="now-playing" role="dialog" aria-label="Now playing" style={paletteStyle}>
      <div className="np-backdrop" aria-hidden="true" />
      <div className="np-overlay" aria-hidden="true" />
      <header
        className="np-header"
        onPointerDown={(event) => {
          if (event.pointerType === 'touch' || event.pointerType === 'pen') swipeStart.current = event.clientY;
        }}
        onPointerUp={(event) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (start !== null && event.clientY - start > 80) setOpen(false);
        }}
      >
        <IconButton
          label="Back to player"
          size="md"
          className="np-round-btn np-back"
          onClick={() => setOpen(false)}
        >
          <ChevronLeft size={20} />
        </IconButton>
      </header>

      <div className="np-layout">
        <section className={`np-left ${artLoaded ? 'is-loaded' : ''}`}>
          <div className="np-art-frame">
            <Artwork src={currentArt} alt={current.title} className="np-art" />
            {!artLoaded && currentArt ? (
              <img src={displayArtwork(currentArt)} alt="" className="preload-img" onLoad={() => setArtLoaded(true)} />
            ) : null}
          </div>
          <div className="np-track-meta">
            <div className="np-title-row">
              <h1>{current.title}</h1>
              <div className="np-title-actions">
                <IconButton
                  label={liked ? 'Remove from liked songs' : 'Add to liked songs'}
                  size="sm"
                  className={liked ? 'is-liked' : ''}
                  onClick={() => void toggleLikeTrack(current)}
                >
                  <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
                </IconButton>
                <IconButton
                  label={downloaded ? 'Available offline in Downloads' : 'Download'}
                  size="sm"
                  className={downloaded ? 'is-downloaded' : ''}
                  onClick={() => {
                    if (downloaded) {
                      setOpen(false);
                      navigate({ page: 'vault' });
                    } else {
                      void downloadTrackAction(current);
                    }
                  }}
                >
                  {downloaded ? <CheckCircle2 size={17} /> : <Download size={17} />}
                </IconButton>
              </div>
            </div>
            <div className="np-artist-line">
              {current.artists?.length
                ? current.artists.map((artist, artistIndex) => (
                    <span key={`${artist.name}-${artistIndex}`}>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => (artist.id ? navigate({ page: 'artist', id: artist.id }) : navigate({ page: 'search', q: artist.name }))}
                      >
                        {artist.name}
                      </button>
                      {artistIndex < current.artists.length - 1 ? ', ' : ''}
                    </span>
                  ))
                : 'Unknown artist'}
              {current.album?.name ? (
                <>
                  <span className="np-dot">—</span>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => current.album?.id && navigate({ page: 'album', id: current.album.id })}
                  >
                    {current.album.name}
                  </button>
                </>
              ) : null}
            </div>
          </div>
          <SeekBar remaining />
          <div className="np-transport-row">
            <TransportControls size="lg" />
            <VolumeControl />
          </div>
        </section>

        <section className="np-right">
          <div className="np-tabs" role="tablist" aria-label="Now playing view">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'lyrics'}
              className={`np-tab ${tab === 'lyrics' ? 'is-active' : ''}`}
              onClick={() => setTab('lyrics')}
            >
              <MicVocal size={16} />
              <span>Lyrics</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'queue'}
              className={`np-tab ${tab === 'queue' ? 'is-active' : ''}`}
              onClick={() => setTab('queue')}
            >
              <ListMusic size={16} />
              <span>Queue</span>
              {upcomingCount > 0 ? <span className="np-tab-count">{upcomingCount}</span> : null}
            </button>
          </div>
          <div className={`np-tab-body ${tab === 'lyrics' ? 'is-lyrics' : ''}`}>
            {tab === 'queue' ? (
              <QueuePanel />
            ) : (
              <LyricsPanel track={current} active={tab === 'lyrics'} />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
