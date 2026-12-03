import type { Track } from '@shared/types';

/**
 * A "lane" is the language/style a listening session started in. YouTube's
 * related-video pages drift between languages, so recommendations keep the
 * session's lane instead of following whatever the raw radio page returns.
 *
 * The hints are deliberately tiny: scripts plus a few common romanised words.
 * When nothing matches we return an empty lane and the player falls back to
 * the listener's saved taste languages.
 */

interface LaneRule {
  id: string;
  script?: RegExp;
  terms: RegExp;
}

export const LANE_RULES: LaneRule[] = [
  {
    id: 'punjabi',
    script: /[\u0A00-\u0A7F]/,
    terms: /\b(punjabi|panjabi|bhangra|dhol|gidha|sidhu|dhanda|dhillon|randhawa|brar|bajwa|cheema|sandhu|moose|talwiinder|punjab)\b/i,
  },
  {
    id: 'hindi',
    script: /[\u0900-\u097F]/,
    terms: /\b(hindi|bollywood|bhopal|bhojpuri?|ghazal)\b/i,
  },
  { id: 'tamil', script: /[\u0B80-\u0BFF]/, terms: /\b(tamil|kollywood)\b/i },
  { id: 'telugu', script: /[\u0C00-\u0C7F]/, terms: /\b(telugu|tollywood)\b/i },
  { id: 'malayalam', script: /[\u0D00-\u0D7F]/, terms: /\b(malayalam|mollywood)\b/i },
  { id: 'kannada', script: /[\u0C80-\u0CFF]/, terms: /\b(kannada|sandalwood)\b/i },
  { id: 'bengali', script: /[\u0980-\u09FF]/, terms: /\b(bengali|bangla|tollygunge)\b/i },
  { id: 'gujarati', script: /[\u0A80-\u0AFF]/, terms: /\b(gujarati)\b/i },
  { id: 'marathi', script: /[\u0900-\u097F]/, terms: /\b(marathi)\b/i },
  { id: 'urdu', script: /[\u0600-\u06FF]/, terms: /\b(urdu|qawwali)\b/i },
  { id: 'arabic', script: /[\u0600-\u06FF]/, terms: /\b(arabic)\b/i },
  { id: 'korean', script: /[\uAC00-\uD7AF\u1100-\u11FF]/, terms: /\b(korean|kpop|k-pop)\b/i },
  { id: 'japanese', script: /[\u3040-\u30FF]/, terms: /\b(japanese|jpop|j-pop)\b/i },
  { id: 'english', terms: /\b(english|pop|rock|hip ?hop|rap|edm|country|jazz|lo-?fi)\b/i },
];

/** Human-readable lane ids, used to keep Home shelves in the same language. */
export type Lane = string;

export function detectLane(tracks: Track[], hint = ''): Lane[] {
  const parts = [hint];
  for (const track of tracks.slice(0, 8)) {
    if (!track) continue;
    parts.push(track.title || '', track.album?.name || '');
    for (const artist of track.artists || []) parts.push(artist.name || '');
  }
  const text = parts.filter(Boolean).join(' ');
  const lanes: Lane[] = [];
  for (const rule of LANE_RULES) {
    if ((rule.script && rule.script.test(text)) || rule.terms.test(text)) lanes.push(rule.id);
  }
  return lanes;
}

export function laneFor(track: Track | undefined, hint = ''): Lane[] {
  return track ? detectLane([track], hint) : detectLane([], hint);
}

export function laneOverlap(lanes: string[], other: string[]): boolean {
  return other.some((lane) => lanes.includes(lane));
}

/**
 * 0 = in the session lane, 1 = language unknown (safe filler), 2 = a
 * different lane. Callers keep groups in that order so the music never jumps
 * to another language while there is still matching material available.
 */
export function laneRank(track: Track, lanes: string[]): number {
  if (!lanes.length) return 0;
  const own = detectLane([track]);
  if (!own.length) return 1;
  return laneOverlap(own, lanes) ? 0 : 2;
}

export function groupByLane<T extends Track>(tracks: T[], lanes: string[]): { matched: T[]; unknown: T[]; other: T[] } {
  const matched: T[] = [];
  const unknown: T[] = [];
  const other: T[] = [];
  for (const track of tracks) {
    const rank = laneRank(track, lanes);
    if (rank === 0) matched.push(track);
    else if (rank === 1) unknown.push(track);
    else other.push(track);
  }
  return { matched, unknown, other };
}

/** Keeps radio material inside the lane once enough matching songs exist. */
export function filterByLane<T extends Track>(tracks: T[], lanes: string[]): T[] {
  if (!lanes.length) return tracks;
  const groups = groupByLane(tracks, lanes);
  if (groups.matched.length >= 4) return groups.matched;
  if (groups.matched.length) return [...groups.matched, ...groups.unknown];
  return [...groups.unknown, ...groups.other];
}

/** Lane hint from the current page: a "Punjabi" search stays Punjabi. */
export function routeLaneHint(route: { page: string; q?: string; title?: string } | undefined): string {
  if (!route) return '';
  if (route.page === 'search' && route.q) return route.q;
  if (route.page === 'browse' && route.title) return route.title;
  return '';
}
