/**
 * YouTube Music uses library-scoped artist IDs such as `MPLAUC...` in some
 * personal library shelves. InnerTube only accepts the public `UC...` channel
 * ID for artist pages, so every artist route passes through this helper.
 */
export function normalizeArtistId(id: string | undefined): string | undefined {
  if (!id) return id;
  return id.startsWith('MPLAUC') ? id.slice(4) : id;
}

/** True for public artist channels and their library-scoped variants. */
export function isArtistId(id: string | undefined): boolean {
  const normalized = normalizeArtistId(id);
  return Boolean(
    normalized &&
      (normalized.startsWith('UC') ||
        normalized.startsWith('FEmusic_library_privately_owned_artist')),
  );
}
