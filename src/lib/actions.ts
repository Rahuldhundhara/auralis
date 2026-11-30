import {
  ArrowDown,
  ArrowUp,
  Cloud,
  Disc3,
  Download,
  FolderCheck,
  Heart,
  HeartOff,
  Link2,
  ListEnd,
  ListMusic,
  ListPlus,
  Play,
  Radio,
  RefreshCw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { Card, NavEndpoint, Track } from '@shared/types';
import type { BrowsePage } from '@shared/types';
import { downloadStateForTrack, useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useUiStore } from '../stores/ui';
import { useCloudStore } from '../stores/cloud';
import { toast } from '../stores/ui';
import { artistsLine } from './format';

export interface TrackMenuContext {
  albumId?: string;
  playlistId?: string;
  localPlaylistId?: string;
  queueIndex?: number;
  trackIndex?: number;
}

export function tracksFromPage(page: BrowsePage | undefined): Track[] {
  if (!page) return [];
  const seen = new Set<string>();
  const output: Track[] = [];
  for (const shelf of page.shelves) {
    for (const item of shelf.items) {
      const track = item.track;
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      output.push(track);
    }
  }
  return output;
}

export function queueForShelf(cards: Card[]): Track[] {
  return cards.map((card) => card.track).filter((track): track is Track => Boolean(track?.id));
}

const prefetchedAt = new Map<string, number>();

/**
 * Warm the stream URL before the user commits to a click. The main process
 * deduplicates concurrent resolves, so a hover prefetch and the following
 * click share one yt-dlp process instead of racing.
 */
export function prefetchTrack(track: Track | undefined) {
  if (!track?.id || track.localPath) return;
  const current = usePlayerStore.getState().current;
  if (current?.id === track.id) return;
  const last = prefetchedAt.get(track.id);
  if (last && Date.now() - last < 90_000) return;
  prefetchedAt.set(track.id, Date.now());
  void window.auralis.player.prefetch(track).catch(() => {
    prefetchedAt.delete(track.id);
  });
}

const TYPE_LABELS = new Set([
  'song',
  'video',
  'album',
  'single',
  'ep',
  'playlist',
  'podcast',
  'episode',
  'artist',
  'profile',
  'mix',
]);

/** Best-effort artist from a card subtitle; skip type labels, years and durations. */
function artistsFromSubtitle(subtitle: string | undefined): Track['artists'] {
  if (!subtitle) return [];
  const parts = subtitle
    .split(/[•·|]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const name = parts.find(
    (part) =>
      !TYPE_LABELS.has(part.toLowerCase()) &&
      !/^\d{4}$/.test(part) &&
      !/^\d+(?::\d+){1,2}$/.test(part),
  );
  return name ? [{ name }] : [];
}

export function trackFromCard(card: Card): Track | undefined {
  if (card.track) return card.track;
  if (['song', 'video', 'episode'].includes(card.type)) {
    return {
      id: card.id,
      type: card.type === 'episode' ? 'episode' : 'song',
      title: card.title,
      artists: card.artists?.length ? card.artists : artistsFromSubtitle(card.subtitle),
      thumbnail: card.thumbnail,
      duration: 0,
      isVideo: false,
    };
  }
  return undefined;
}

export function openCard(card: Card) {
  if (card.track || ['song', 'video', 'episode'].includes(card.type)) {
    void playCard(card);
    return;
  }
  const id = card.browseId || card.id;
  if (card.type === 'album' || card.type === 'single' || card.type === 'ep') {
    useNavStore.getState().navigate({ page: 'album', id });
  } else if (card.type === 'artist') {
    useNavStore.getState().navigate({ page: 'artist', id });
  } else if (card.type === 'playlist') {
    useNavStore.getState().navigate({ page: 'playlist', id });
  } else if (card.type === 'podcast') {
    useNavStore.getState().navigate({ page: 'podcast', id });
  } else if (card.type === 'profile') {
    useNavStore.getState().navigate({ page: 'artist', id });
  } else {
    useNavStore.getState().navigate({ page: 'browse', id, params: card.params, title: card.title });
  }
}

async function fetchPageForCard(card: Card): Promise<BrowsePage | undefined> {
  const id = card.browseId || card.id;
  if (card.type === 'album' || card.type === 'single' || card.type === 'ep') return window.auralis.yt.album(id);
  if (card.type === 'playlist') return window.auralis.yt.playlist(id);
  if (card.type === 'artist') return window.auralis.yt.artist(id);
  if (card.type === 'podcast') return window.auralis.yt.podcast(id);
  return undefined;
}

export async function playCard(card: Card, queue?: Track[], index = 0) {
  const direct = trackFromCard(card);
  if (direct) {
    const list = queue?.length ? queue : [direct];
    const start = queue?.length ? Math.max(0, index) : 0;
    usePlayerStore.getState().playQueue(list, start);
    return;
  }
  try {
    const page = await fetchPageForCard(card);
    const tracks = tracksFromPage(page);
    if (!tracks.length) {
      toast('This release has no playable tracks.', 'error');
      return;
    }
    usePlayerStore.getState().playQueue(tracks, 0);
  } catch (error: any) {
    toast(`Could not play “${card.title}”: ${error?.message || error}`, 'error');
  }
}

export async function shuffleCard(card: Card) {
  const direct = trackFromCard(card);
  if (direct) {
    usePlayerStore.getState().playQueue([direct], 0);
    return;
  }
  try {
    const page = await fetchPageForCard(card);
    const tracks = tracksFromPage(page);
    if (!tracks.length) return;
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    usePlayerStore.getState().playQueue(shuffled, 0);
  } catch (error: any) {
    toast(`Could not start shuffle: ${error?.message || error}`, 'error');
  }
}

export async function queueCardNext(card: Card) {
  const direct = trackFromCard(card);
  if (direct) {
    usePlayerStore.getState().playNext(direct);
    return;
  }
  try {
    const page = await fetchPageForCard(card);
    const tracks = tracksFromPage(page);
    const player = usePlayerStore.getState();
    if (!tracks.length) return;
    const queue = [...player.queue];
    queue.splice(player.index + 1, 0, ...tracks);
    usePlayerStore.setState({ queue });
    toast(`Queued ${tracks.length} tracks to play next.`, 'success');
  } catch (error: any) {
    toast(`Could not queue this release: ${error?.message || error}`, 'error');
  }
}

export function playPage(page: BrowsePage | undefined) {
  const tracks = tracksFromPage(page);
  if (!tracks.length) {
    toast('No playable songs on this page.', 'error');
    return;
  }
  usePlayerStore.getState().playQueue(tracks, 0);
}

export function shufflePage(page: BrowsePage | undefined) {
  const tracks = tracksFromPage(page);
  if (!tracks.length) return;
  const shuffled = [...tracks].sort(() => Math.random() - 0.5);
  usePlayerStore.getState().playQueue(shuffled, 0);
}

export async function playEndpoint(endpoint: NavEndpoint | undefined) {
  if (!endpoint) return;
  try {
    if (endpoint.playlistId) {
      const page = await window.auralis.yt.playlist(endpoint.playlistId);
      playPage(page);
      return;
    }
    if (endpoint.videoId) {
      const result = await window.auralis.yt.next(endpoint);
      if (result.tracks.length) {
        const index = Math.max(0, result.currentIndex || 0);
        usePlayerStore.getState().playQueue(result.tracks, index);
      }
      return;
    }
    if (endpoint.browseId) {
      const page = await window.auralis.yt.browseEndpoint(endpoint);
      playPage(page);
    }
  } catch (error: any) {
    toast(`Could not start playback: ${error?.message || error}`, 'error');
  }
}

export function addTrackToQueue(track: Track) {
  usePlayerStore.getState().addToQueue(track);
}

export function playTrackNext(track: Track) {
  usePlayerStore.getState().playNext(track);
}

export function startTrackRadio(track: Track) {
  void usePlayerStore.getState().startRadio(track);
}

export async function toggleLikeTrack(track: Track) {
  try {
    const liked = await useAppStore.getState().toggleLike(track);
    toast(liked ? 'Added to liked songs.' : 'Removed from liked songs.', 'success');
  } catch (error: any) {
    toast(`Could not update liked songs: ${error?.message || error}`, 'error');
  }
}

/** Downloads are only meaningful for remote YouTube-backed tracks. */
export function canDownloadTrack(track: Track): boolean {
  if (track.localPath || track.source === 'local' || track.source === 'download') return false;
  return Boolean(track.id);
}

export async function downloadTrackAction(track: Track) {
  if (!canDownloadTrack(track)) {
    toast(
      track.localPath || track.source === 'local' || track.source === 'download'
        ? 'This track is already available offline.'
        : 'Downloads are not available for this track.',
      'info',
    );
    return;
  }
  const app = useAppStore.getState();
  const { state, item } = downloadStateForTrack(app.library.downloads, track.id);
  if (state === 'done') {
    const message = item?.path
      ? 'Already downloaded. Opening the file location.'
      : 'Already downloaded.';
    toast(message, 'success', item?.path ? {
      label: 'Show file',
      onClick: () => void window.auralis.app.showItemInFolder(item.path!),
    } : undefined);
    return;
  }
  if (state === 'downloading' || state === 'queued') {
    toast('This song is already downloading.', 'info');
    return;
  }
  if (state === 'paused' && item) {
    try {
      await window.auralis.player.resumeDownload(item.id);
      await app.refreshLibrary();
      toast(`Resumed downloading “${track.title}”.`, 'success');
    } catch (error: any) {
      toast(`Could not resume download: ${error?.message || error}`, 'error');
    }
    return;
  }
  await app.downloadTrack(track);
}

/** Shared Like/Download items used by every song menu in the app. */
export function trackLikeDownloadItems(track: Track): any[] {
  const app = useAppStore.getState();
  const liked = app.isLiked(track.id);
  const { state, item } = downloadStateForTrack(app.library.downloads, track.id);
  const items: any[] = [
    {
      label: liked ? 'Remove from liked songs' : 'Add to liked songs',
      icon: liked ? HeartOff : Heart,
      onClick: () => void toggleLikeTrack(track),
    },
  ];
  if (state === 'done') {
    items.push({
      label: 'Already downloaded',
      icon: FolderCheck,
      onClick: () => {
        if (item?.path) void window.auralis.app.showItemInFolder(item.path);
        else toast('Downloaded file is no longer available.', 'error');
      },
    });
  } else if (state === 'downloading') {
    items.push({
      label: `Downloading ${Math.round(item?.progress || 0)}%`,
      icon: Download,
      disabled: true,
    });
  } else if (state === 'queued') {
    items.push({ label: 'Queued for download', icon: Download, disabled: true });
  } else if (state === 'paused' && item) {
    items.push({
      label: 'Resume download',
      icon: Play,
      onClick: () => void downloadTrackAction(track),
    });
  } else if (state === 'error' || state === 'cancelled') {
    items.push({
      label: 'Retry download',
      icon: RefreshCw,
      onClick: () => void downloadTrackAction(track),
    });
  } else {
    items.push({
      label: canDownloadTrack(track) ? 'Download' : 'Download unavailable',
      icon: Download,
      disabled: !canDownloadTrack(track),
      onClick: () => void downloadTrackAction(track),
    });
  }
  return items;
}

export function copyTrackLink(track: Track) {
  const link = `https://music.youtube.com/watch?v=${track.id}`;
  void navigator.clipboard
    .writeText(link)
    .then(() => toast('Link copied to clipboard.', 'success'))
    .catch(() => toast('Could not copy the link.', 'error'));
}

export function openArtist(id?: string, name?: string) {
  if (id) {
    useNavStore.getState().navigate({ page: 'artist', id });
    return;
  }
  if (name) useNavStore.getState().navigate({ page: 'search', q: name });
}

export function openAlbum(id?: string) {
  if (id) useNavStore.getState().navigate({ page: 'album', id });
}

export function showTrackMenu(track: Track, event: { clientX: number; clientY: number }, context: TrackMenuContext = {}) {
  const app = useAppStore.getState();
  const player = usePlayerStore.getState();
  const ui = useUiStore.getState();
  const [likeItem, downloadItem] = trackLikeDownloadItems(track);
  const localPlaylist = context.localPlaylistId
    ? app.library.playlists.find((playlist) => playlist.id === context.localPlaylistId)
    : undefined;
  const items = [
    { label: 'Play now', icon: Play, onClick: () => player.playQueue([track], 0) },
    { label: 'Play next', icon: ListEnd, onClick: () => player.playNext(track) },
    { label: 'Add to queue', icon: ListPlus, onClick: () => player.addToQueue(track) },
    { label: 'Start radio', icon: Radio, onClick: () => void player.startRadio(track) },
    { separator: true },
    likeItem,
    { label: 'Add to playlist', icon: ListMusic, onClick: () => ui.openDialog({ type: 'add-to-playlist', track }) },
    ...(() => {
      const cloud = useCloudStore.getState();
      if (!cloud.uid || !cloud.playlists.length) return [];
      return [
        {
          label: 'Add to cloud playlist',
          icon: Cloud,
          submenu: cloud.playlists.map((playlist) => ({
            label: playlist.name,
            onClick: () => {
              void cloud.addSongToPlaylist(playlist.id, track).then(() => toast(`Added to ${playlist.name}.`, 'success'));
            },
          })),
        },
      ];
    })(),
    ...(app.session.hasCookies
      ? [
          {
            label: 'Add to YouTube Music playlist',
            icon: ListPlus,
            onClick: () => ui.openDialog({ type: 'yt-playlist', track }),
          },
        ]
      : []),
    downloadItem,
    { separator: true },
    ...(track.album?.id
      ? [{ label: 'Go to album', icon: Disc3, onClick: () => openAlbum(track.album?.id) }]
      : []),
    ...(track.artists?.some((artist) => artist.id)
      ? [
          {
            label: 'Go to artist',
            icon: User,
            onClick: () => {
              const artist = track.artists.find((entry) => entry.id);
              openArtist(artist?.id, artist?.name);
            },
          },
        ]
      : []),
    ...(context.queueIndex !== undefined
      ? [
          {
            label: 'Remove from queue',
            icon: X,
            onClick: () => player.removeQueueAt(context.queueIndex!),
          },
        ]
      : []),
    ...(context.localPlaylistId
      ? [
          ...(context.trackIndex !== undefined
            ? [
                {
                  label: 'Move up',
                  icon: ArrowUp,
                  disabled: context.trackIndex === 0,
                  onClick: () => {
                    void app
                      .reorderPlaylist(context.localPlaylistId!, context.trackIndex!, context.trackIndex! - 1)
                      .catch((error: any) => toast(`Could not reorder: ${error?.message || error}`, 'error'));
                  },
                },
                {
                  label: 'Move down',
                  icon: ArrowDown,
                  disabled: context.trackIndex >= (localPlaylist?.tracks.length ?? 1) - 1,
                  onClick: () => {
                    void app
                      .reorderPlaylist(context.localPlaylistId!, context.trackIndex!, context.trackIndex! + 1)
                      .catch((error: any) => toast(`Could not reorder: ${error?.message || error}`, 'error'));
                  },
                },
                { separator: true },
              ]
            : []),
          {
            label: 'Remove from this playlist',
            icon: Trash2,
            danger: true,
            onClick: () => {
              void app.removeFromPlaylist(context.localPlaylistId!, track.id).then(() => toast('Removed from playlist.'));
            },
          },
        ]
      : []),
    ...(context.playlistId && track.setVideoId && app.session.hasCookies
      ? [
          {
            label: 'Remove from YouTube playlist',
            icon: Trash2,
            danger: true,
            onClick: () => {
              void window.auralis.yt
                .removeFromYTPlaylist(context.playlistId!, track.id, track.setVideoId!)
                .then(() => toast('Removed from the YouTube playlist.', 'success'))
                .catch((error) => toast(`Could not remove the track: ${error?.message || error}`, 'error'));
            },
          },
        ]
      : []),
    { separator: true },
    { label: 'Copy link', icon: Link2, onClick: () => copyTrackLink(track) },
  ];
  ui.openMenu(event.clientX, event.clientY, items);
}

export function showCardMenu(card: Card, event: { clientX: number; clientY: number }) {
  const app = useAppStore.getState();
  const ui = useUiStore.getState();
  const items: any[] = [
    { label: 'Play', icon: Play, onClick: () => void playCard(card) },
    { label: 'Shuffle', icon: ListMusic, onClick: () => void shuffleCard(card) },
    { label: 'Play next', icon: ListEnd, onClick: () => void queueCardNext(card) },
    { separator: true },
  ];
  if (card.type === 'album' || card.type === 'single' || card.type === 'ep') {
    const saved = app.isAlbumSaved(card.id);
    items.push({
      label: saved ? 'Remove from library' : 'Save album',
      icon: saved ? HeartOff : Heart,
      onClick: () => void app.toggleSaveAlbum(card),
    });
    items.push({ label: 'Go to album', icon: Disc3, onClick: () => openCard(card) });
  } else if (card.type === 'artist') {
    const saved = app.isArtistSaved(card.id);
    items.push({
      label: saved ? 'Unfollow artist' : 'Follow artist',
      icon: saved ? HeartOff : Heart,
      onClick: () => void app.toggleSaveArtist(card),
    });
    items.push({ label: 'Go to artist', icon: User, onClick: () => openCard(card) });
  } else if (card.type === 'playlist' || card.type === 'podcast') {
    items.push({ label: 'Open', icon: ListMusic, onClick: () => openCard(card) });
  }
  if (card.track) {
    items.push(
      { separator: true },
      ...trackLikeDownloadItems(card.track),
      { label: 'Copy link', icon: Link2, onClick: () => copyTrackLink(card.track!) },
    );
  }
  ui.openMenu(event.clientX, event.clientY, items);
}

export function searchFor(text: string) {
  useNavStore.getState().navigate({ page: 'search', q: text });
}

export function artistNames(track: Track): string {
  return artistsLine(track.artists);
}
