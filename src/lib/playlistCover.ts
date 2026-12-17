import type { LocalPlaylist, Track } from '@shared/types';
import { trackThumbnail } from './image';

type PlaylistArtworkLike =
  | Pick<
      LocalPlaylist,
      'cover' | 'customCover' | 'tracks'
    >
  | {
      cover?: string;
      customCover?: string;
      songs?: Track[];
    };

/**
 * Single source of truth for playlist artwork. A custom cover always wins over
 * the automatic/default cover; the existing automatic selection is untouched
 * when no custom cover is set.
 */
export function playlistCoverArtwork(playlist?: PlaylistArtworkLike | null): string | undefined {
  if (!playlist) return undefined;
  if (playlist.customCover) return playlist.customCover;
  if (playlist.cover) return playlist.cover;
  const tracks = 'tracks' in playlist ? playlist.tracks : playlist.songs;
  if (!Array.isArray(tracks)) return undefined;
  for (const track of tracks) {
    const thumbnail = trackThumbnail(track);
    if (thumbnail) return thumbnail;
  }
  return undefined;
}

export function playlistHasCustomCover(playlist?: { customCover?: string } | null): boolean {
  return Boolean(playlist?.customCover);
}
