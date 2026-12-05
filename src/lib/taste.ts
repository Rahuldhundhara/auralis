import type { LibraryData, PlayEvent, Track } from '@shared/types';
import { laneRank } from './lane';

/**
 * The local recommender. Spotify-style ranking built entirely from the
 * signals Auralis already records — play events (completed vs skipped),
 * liked songs, downloads and the recent list — with no account required.
 *
 * Three jobs:
 *  1. A taste profile: artist affinities, repeat favourites, skip-prone
 *     artists and diverse seed tracks.
 *  2. Radio curation: shape the raw YouTube radio pages so the queue
 *     avoids repeats and junk, favours liked artists and never stacks
 *     one artist back to back.
 *  3. "Made for you" mixes: On repeat + a daily Discover mix of songs
 *     the listener has never played.
 */

const DAY_MS = 86_400_000;
/** Recency half-life: an event from 14 days ago counts half as much. */
const HALF_LIFE_DAYS = 14;
/** Events inside this window are treated as "just heard" for repeat-avoidance. */
const REPEAT_AVOID_DAYS = 7;
/** Skips recorded before this much listening are still skip signals. */
const MAX_EVENTS = 500;

export interface TasteProfile {
  /** Normalised 0..1 affinity per artist name (lowercased). */
  artistAffinity: Map<string, number>;
  /** Artists the listener keeps skipping — dropped from radio queues. */
  skipArtists: Set<string>;
  /** Every track id with a recorded play event. */
  playedIds: Set<string>;
  /** Track ids played inside the repeat-avoidance window. */
  recentIds: Set<string>;
  /** Song identities (normalised title+artist) ever played, across uploads. */
  playedKeys: Set<string>;
  /** Song identities played inside the repeat-avoidance window. */
  recentKeys: Set<string>;
  /** Tracks the listener keeps finishing, best first. */
  onRepeat: Track[];
  /** Diverse, high-affinity seeds for starting radio sessions. */
  seedTracks: Track[];
  /** Strongest artists, best first. */
  topArtists: Array<{ name: string; score: number }>;
}

const EMPTY_PROFILE: TasteProfile = {
  artistAffinity: new Map(),
  skipArtists: new Set(),
  playedIds: new Set(),
  recentIds: new Set(),
  playedKeys: new Set(),
  recentKeys: new Set(),
  onRepeat: [],
  seedTracks: [],
  topArtists: [],
};

const key = (value: string) => value.trim().toLowerCase();

/** Normalised title: case, parenthetical and bracket noise removed. */
export function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\((?:[^)]*)\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Collapse whitespace/punctuation noise so "Song (Live)" can't dodge dedupe. */
export function trackKey(track: Pick<Track, 'title' | 'artists'>): string {
  return `${key(track.artists[0]?.name || '')}|${titleKey(track.title)}`;
}

function recencyWeight(playedAt: number, now: number): number {
  const days = Math.max(0, (now - playedAt) / DAY_MS);
  return Math.pow(0.5, days / HALF_LIFE_DAYS);
}

/**
 * Builds the profile. Events are the strongest signal: finishing a song
 * is a plus, bailing after 4+ seconds is a skip. Likes and downloads are
 * persistent taste, the recent list is a light touch.
 */
export interface CloudSignals {
  liked: Track[];
  history: Track[];
  recent: Track[];
  skipped: Track[];
}

export function buildTasteProfile(library: LibraryData, now = Date.now(), cloud?: CloudSignals): TasteProfile {
  const events = (library.events || []).slice(0, MAX_EVENTS);
  const cloudLiked = cloud?.liked || [];
  const cloudHistory = cloud?.history || [];
  const cloudRecent = cloud?.recent || [];
  const cloudSkipped = cloud?.skipped || [];
  if (!events.length && !library.liked.length && !library.downloads.length && !cloudLiked.length && !cloudHistory.length) {
    return EMPTY_PROFILE;
  }

  const raw = new Map<string, number>();
  const skipStats = new Map<string, { skips: number; plays: number }>();
  const playedIds = new Set<string>();
  const recentIds = new Set<string>();
  const playedKeys = new Set<string>();
  const recentKeys = new Set<string>();
  const completions = new Map<string, { count: number; lastAt: number; event: PlayEvent }>();

  for (const track of [...cloudHistory, ...cloudRecent]) {
    if (!track?.id) continue;
    playedIds.add(track.id);
    playedKeys.add(trackKey(track));
  }

  for (const event of events) {
    playedIds.add(event.trackId);
    if (now - event.playedAt <= REPEAT_AVOID_DAYS * DAY_MS) recentIds.add(event.trackId);
    const identity = trackKey({ title: event.title, artists: [{ name: event.artist }] });
    playedKeys.add(identity);
    if (now - event.playedAt <= REPEAT_AVOID_DAYS * DAY_MS) recentKeys.add(identity);
    const artistKey = key(event.artist);
    const weight = recencyWeight(event.playedAt, now);
    const delta = (event.completed ? 1 : -0.6) * weight;
    raw.set(artistKey, (raw.get(artistKey) || 0) + delta);
    const stats = skipStats.get(artistKey) || { skips: 0, plays: 0 };
    stats.plays += 1;
    if (!event.completed) stats.skips += 1;
    skipStats.set(artistKey, stats);
    if (event.completed) {
      const entry = completions.get(event.trackId);
      if (entry) {
        entry.count += 1;
        entry.lastAt = Math.max(entry.lastAt, event.playedAt);
      } else {
        completions.set(event.trackId, { count: 1, lastAt: event.playedAt, event });
      }
    }
  }

  for (const track of [...library.liked, ...cloudLiked]) {
    if (!track) continue;
    const artist = key(track.artists[0]?.name || '');
    raw.set(artist, (raw.get(artist) || 0) + 2.5);
  }
  // Cloud history: recent plays are a strong "keep giving me this" signal.
  for (const track of cloudHistory) {
    if (!track) continue;
    const artist = key(track.artists[0]?.name || '');
    raw.set(artist, (raw.get(artist) || 0) + 1.2);
  }
  // Skipped early: penalise the artist so recommendations drift away from it.
  for (const track of cloudSkipped) {
    if (!track) continue;
    const artist = key(track.artists[0]?.name || '');
    raw.set(artist, (raw.get(artist) || 0) - 2);
    skipStats.set(artist, { skips: (skipStats.get(artist)?.skips || 0) + 1, plays: (skipStats.get(artist)?.plays || 0) + 1 });
  }
  for (const download of library.downloads || []) {
    const track = download.track;
    if (!track) continue;
    raw.set(key(track.artists[0]?.name || ''), (raw.get(key(track.artists[0]?.name || '')) || 0) + 1.5);
  }
  for (const track of [...(library.recent || []), ...cloudRecent]) {
    if (!track) continue;
    const artist = key(track.artists[0]?.name || '');
    raw.set(artist, (raw.get(artist) || 0) + 0.3);
  }

  const scores = [...raw.values()].filter((value) => value > 0);
  const max = Math.max(0.001, ...scores);
  const artistAffinity = new Map<string, number>();
  for (const [name, value] of raw) {
    if (value > 0) artistAffinity.set(name, Math.min(1, value / max));
  }

  const skipArtists = new Set<string>();
  for (const [name, stats] of skipStats) {
    if (stats.plays >= 3 && stats.skips / stats.plays >= 0.6 && (raw.get(name) || 0) < 0) {
      skipArtists.add(name);
    }
  }

  const topArtists = [...artistAffinity.entries()]
    .map(([name, score]) => ({ name, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  // On repeat: completed plays, ranked by completions and recency, resolved
  // to full Track objects so they are playable.
  const trackIndex = new Map<string, Track>();
  for (const track of [...library.recent, ...library.liked, ...cloudHistory, ...cloudRecent, ...cloudLiked]) {
    if (track?.id && !trackIndex.has(track.id)) trackIndex.set(track.id, track);
  }
  const onRepeat: Track[] = [];
  for (const [trackId, entry] of [...completions.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].lastAt - a[1].lastAt)
    .slice(0, 10)) {
    const known = trackIndex.get(trackId);
    onRepeat.push(
      known ||
        ({
          id: trackId,
          type: entry.event.album ? 'song' : 'song',
          title: entry.event.title,
          artists: [{ name: entry.event.artist }],
          album: entry.event.album ? { name: entry.event.album } : undefined,
          duration: entry.event.duration,
          source: 'youtube',
        } as Track),
    );
  }

  // Seeds: liked first, then repeats, then downloads — max 2 per artist so a
  // single heavy artist cannot own every radio session.
  const perArtist = new Map<string, number>();
  const seedTracks: Track[] = [];
  const candidates = [...library.liked, ...cloudLiked, ...onRepeat, ...(library.downloads || []).map((d) => d.track)].filter(Boolean) as Track[];
  const seen = new Set<string>();
  for (const track of candidates) {
    if (seen.has(track.id)) continue;
    const artistKey = key(track.artists[0]?.name || '');
    const count = perArtist.get(artistKey) || 0;
    if (count >= 2) continue;
    seen.add(track.id);
    perArtist.set(artistKey, count + 1);
    seedTracks.push(track);
    if (seedTracks.length >= 10) break;
  }

  return { artistAffinity, skipArtists, playedIds, recentIds, playedKeys, recentKeys, onRepeat, seedTracks, topArtists };
}

/**
 * Stable per-library memo: recomputed only when the signals change size.
 * The player store calls this on every radio page, so it must be cheap.
 */
let cachedProfile: TasteProfile | undefined;
let cachedSignature = '';
export function tasteProfile(library: LibraryData, cloud?: CloudSignals): TasteProfile {
  const signature = [
    library.events?.length || 0,
    library.liked?.length || 0,
    library.recent?.length || 0,
    library.downloads?.length || 0,
    cloud?.liked.length || 0,
    cloud?.history.length || 0,
    cloud?.recent.length || 0,
    cloud?.skipped.length || 0,
  ].join(':');
  if (signature === cachedSignature && cachedProfile) return cachedProfile;
  cachedSignature = signature;
  cachedProfile = buildTasteProfile(library, Date.now(), cloud);
  return cachedProfile;
}

/** 0..1 affinity for the first artist of a track. */
export function artistScore(profile: TasteProfile, track: Track): number {
  return profile.artistAffinity.get(key(track.artists[0]?.name || '')) || 0;
}

export interface CurateOptions {
  /** Title of the song that seeded this station. */
  seedTitle?: string;
  /** Primary artist of the seed. */
  seedArtist?: string;
  /** Language/style lane the session started in (e.g. `['punjabi']`). */
  lanes?: string[];
}

/**
 * Shapes a raw radio page into something worth queueing. YouTube's order is
 * the relevance signal and is kept, subject to:
 *  - no duplicates by video id or normalised title+artist
 *  - no songs from the repeat-avoidance window, across uploads of the same song
 *    (relaxed for a seeded station so related songs the listener already
 *    played are not thrown away and the station does not drift)
 *  - skip-prone artists filtered out entirely
 *  - covers/variants of the seed song (same normalised title, different
 *    artist) are dropped — the listener picked one exact performance, so
 *    every other upload of that same-named song is noise
 *  - one artist never back-to-back where the data allows it
 *  - an artist at most 3 times per page
 *
 * For a station seeded from a clicked/search song, the seed's own artist is
 * pulled to the front and the rest of YouTube's order is preserved. Profile
 * "loved artist" anchors are only used for generic (unseeded) autoplay — they
 * must not jump ahead of the song the listener actually picked, otherwise the
 * very next track is unrelated to the search.
 */
export function curateRadioTracks(
  incoming: Track[],
  profile: TasteProfile,
  now = Date.now(),
  options: CurateOptions = {},
): Track[] {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const artistCount = new Map<string, number>();
  const out: Track[] = [];
  const pending: Track[] = [];
  const strongProfile = profile.topArtists.length >= 3;
  const seedKey = options.seedTitle ? titleKey(options.seedTitle) : '';
  const seedArtistKey = key(options.seedArtist || '');
  const seeded = Boolean(seedArtistKey);

  const artistOf = (track: Track) => key(track.artists[0]?.name || '');
  const isSeedArtist = (track: Track) =>
    (track.artists || []).some((artist) => key(artist.name) === seedArtistKey);

  const push = (track: Track): void => {
    out.push(track);
    artistCount.set(artistOf(track), (artistCount.get(artistOf(track)) || 0) + 1);
  };

  const accepted: Array<{ track: Track; loved: boolean }> = [];
  for (const track of incoming) {
    if (!track?.id || seenIds.has(track.id)) continue;
    const dedupeKey = trackKey(track);
    // A seeded station must keep related songs even if they were played
    // before — dropping them makes the station thin and it drifts to a
    // different style. Generic autoplay still honours the avoidance window.
    if (seenKeys.has(dedupeKey) || (!seeded && profile.recentKeys.has(dedupeKey))) continue;
    if (!seeded && profile.recentIds.has(track.id)) continue;
    const artistKey = artistOf(track);
    if (profile.skipArtists.has(artistKey)) continue;
    if ((artistCount.get(artistKey) || 0) >= 3) continue;
    if (seedKey && titleKey(track.title) === seedKey && artistKey !== seedArtistKey) continue;
    accepted.push({ track, loved: strongProfile && artistScore(profile, track) >= 0.5 });
    seenIds.add(track.id);
    seenKeys.add(dedupeKey);
  }

  // Seeded stations follow the song the listener picked: same-artist tracks
  // first, then YouTube's own relevance order. Loved-artist anchors are kept
  // only for generic autoplay where there is no seed to stay faithful to.
  // A session that started in Punjabi (or any other lane) keeps that lane.
  // Same-language songs come first; songs from another language are only used
  // as a last-resort filler when the radio page has nothing in the lane.
  const laneOptions = options.lanes || [];
  const inLane = laneOptions.length
    ? accepted.filter((entry) => laneRank(entry.track, laneOptions) === 0)
    : accepted;
  const fallbackLane = laneOptions.length
    ? [...inLane, ...accepted.filter((entry) => laneRank(entry.track, laneOptions) === 1)]
    : accepted;
  const lanePool = inLane.length >= 4 ? inLane : fallbackLane.length ? fallbackLane : accepted;

  const ordered = seeded
    ? [
        ...lanePool.filter((entry) => isSeedArtist(entry.track)).map((entry) => entry.track),
        ...lanePool.filter((entry) => !isSeedArtist(entry.track)).map((entry) => entry.track),
      ]
    : [
        ...lanePool.filter((entry) => entry.loved).slice(0, 3).map((entry) => entry.track),
        ...lanePool.filter((entry) => !entry.loved).map((entry) => entry.track),
        ...lanePool.filter((entry) => entry.loved).slice(3).map((entry) => entry.track),
      ];

  // Greedy interleave: a track that would repeat the last artist waits in
  // `pending` and jumps in at the first later slot with a different artist.
  for (const track of ordered) {
    if ((artistCount.get(artistOf(track)) || 0) >= 3) continue;
    const last = out[out.length - 1];
    if (last && artistOf(last) === artistOf(track)) {
      pending.push(track);
      continue;
    }
    push(track);
    for (let index = 0; index < pending.length; ) {
      const candidate = pending[index];
      if ((artistCount.get(artistOf(candidate)) || 0) >= 3) {
        pending.splice(index, 1);
        continue;
      }
      if (artistOf(out[out.length - 1]) === artistOf(candidate)) {
        index += 1;
        continue;
      }
      pending.splice(index, 1);
      push(candidate);
    }
  }
  // Whatever is left over (single-artist data) still queues, cap permitting.
  for (const track of pending) {
    if ((artistCount.get(artistOf(track)) || 0) >= 3) continue;
    push(track);
  }
  return out;
}

export interface MixResult {
  title: string;
  subtitle: string;
  tracks: Track[];
}

/** "On repeat": the listener's most-finished songs, ready to play. */
export function onRepeatMix(profile: TasteProfile): MixResult | null {
  const tracks = profile.onRepeat.slice(0, 10);
  if (tracks.length < 3) return null;
  return {
    title: 'On repeat',
    subtitle: 'Songs you keep coming back to',
    tracks,
  };
}

/**
 * "Discover mix": songs from the listener's taste radius they have never
 * played. Seeded from a rotating profile seed so the mix changes daily,
 * filled from the real YouTube radio for that seed.
 */
export function discoverSeed(profile: TasteProfile, cloud?: CloudSignals): Track | null {
  const seeds = profile.seedTracks;
  if (!seeds.length) return null;
  const day = Math.floor(Date.now() / DAY_MS);

  // When cloud taste is available, prefer a song from the user's strongest
  // artists so YouTube's radio starts inside their actual preference, not a
  // random liked one-off.
  const pools = [...(cloud?.liked || []), ...(cloud?.history || []), ...seeds];
  for (const artist of profile.topArtists) {
    const pool = pools.filter(
      (track) => key(track.artists[0]?.name || '') === artist.name && !profile.skipArtists.has(artist.name),
    );
    if (!pool.length) continue;
    const dayPool = pool[day % pool.length];
    if (dayPool?.id) return dayPool;
  }

  const ordered = [...seeds].sort(
    (a, b) => artistScore(profile, b) - artistScore(profile, a),
  );
  const strong = ordered.slice(0, Math.min(5, ordered.length));
  return strong[day % strong.length] || seeds[0];
}

/**
 * Ranks raw recommendation candidates by the listener's profile: liked and
 * frequently played artists first, skip-prone artists last, already-heard
 * songs removed. Used for the "For you" shelf.
 */
export function recommendTracks(
  incoming: Track[],
  profile: TasteProfile,
  limit = 12,
  lanes: string[] = [],
): Track[] {
  const seen = new Set<string>();
  const grouped = lanes.length
    ? (() => {
        const ranked = incoming.map((track) => ({ track, rank: laneRank(track, lanes) }));
        const best = Math.min(...ranked.map((item) => item.rank));
        const pool = ranked.filter((item) => item.rank === best || (best > 0 && item.rank === best + 1));
        // If the radio page has a decent set of in-lane songs, ignore the
        // other-language tail entirely instead of mixing it into the shelf.
        if (best === 0 && ranked.filter((item) => item.rank === 0).length >= 4) {
          return ranked.filter((item) => item.rank === 0);
        }
        return pool;
      })().map((item) => item.track)
    : incoming;
  return grouped
    .filter((track) => {
      if (!track?.id || seen.has(track.id)) return false;
      if (profile.playedIds.has(track.id) || profile.playedKeys.has(trackKey(track))) return false;
      if (profile.skipArtists.has(key(track.artists[0]?.name || ''))) return false;
      seen.add(track.id);
      return true;
    })
    .map((track) => ({ track, score: artistScore(profile, track) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.track);
}
