import type { PersonalizationPreferences, Track } from '@shared/types';

export interface TasteProfile {
  artists: Record<string, number>;
  languages: Record<string, number>;
  plays: number;
  updatedAt?: unknown;
}

export function emptyTaste(): TasteProfile {
  return { artists: {}, languages: {}, plays: 0 };
}

const PUNJABI_ARTISTS = [
  'diljit dosanjh', 'ap dhillon', 'shubh', 'sidhu moose wala', 'karan aujla',
  'guru randhawa', 'jassi gill', 'harrdy sandhu', 'parmish verma', 'ammy virk',
  'b praak', 'jaani', 'ninja', 'garry sandhu', 'ranjit bawa', 'gippy grewal',
  'hardy sandhu', 'mansher', 'sartaj', 'kanika kapoor', 'noor jehan',
  'chamkila', 'manmohan waris', 'satinder sartaaj', 'harbhajan mann',
  'jazzy b', 'bohemia', 'ikky', 'ishqinder', 'arvindxr', 'preet hundal',
  'shinda kahlon', 'talha anjum', 'gur sidhu', 'the kidd', 'desi crew',
  'yo yo honey singh', 'dhana nyoliwala', 'parry sidhu', 'ronnie singh',
  'deepak dhillon', 'babbu maan', 'surjit bindrakhia', 'leanne manuel',
  'sultaan', 'rajvir jawanda', 'niv', 'a kay', 'basex', 'kraft',
];

const HINDI_ARTISTS = [
  'arijit singh', 'atif aslam', 'sonu nigam', 'shreya ghoshal', 'kishore kumar',
  'mohammed rafi', 'armaan malik', 'jubin nautiyal', 'darshan raval',
  'neha kakkar', 'tanishk bagchi', 'vishal mishra', 'ankit tiwari',
  'aakash singh', 'udit narayan', 'anup jalota', 'palak muchhal',
  'sachet', 'parampara', 'mithoon', 'pritam', 'anirudh', 'ar rahman',
  'a.r. rahman', 'shankar mahadevan', 'sukhwinder singh', 'sunidhi chauhan',
  'burkha', 'sanam puri', 'papon', 'raghav sachar', 'kk', 'krishnakumar kunrath',
  'badshah', 'raftaar', 'ikoo', 'divine', 'emiway', 'mc stan', 'naezy',
];

function includesAny(text: string, needles: string[]): boolean {
  return needles.some((needle) => text.includes(needle));
}

function artistNames(track: Track): string[] {
  return (track.artists || []).map((artist) => (artist.name || '').toLowerCase()).filter(Boolean);
}

/**
 * Best-effort language guess for a track. Returns '' when nothing reliable
 * can be said, so callers treat the track as neutral instead of guessing.
 */
export function trackLanguage(track: Track): string {
  const haystack = [
    track.title || '',
    ...artistNames(track),
    track.album?.name || '',
  ].join(' ').toLowerCase();

  if (/[\u0a00-\u0a7f]/.test(haystack)) return 'punjabi';
  if (/[\u0900-\u097f]/.test(haystack)) return 'hindi';

  if (includesAny(haystack, PUNJABI_ARTISTS)) return 'punjabi';
  if (includesAny(haystack, HINDI_ARTISTS)) return 'hindi';
  return '';
}

export function tasteKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.#$\[\]/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

type TasteKind = 'played' | 'liked' | 'skipped';

const WEIGHTS: Record<TasteKind, number> = { played: 1, liked: 3, skipped: -2 };

export function bumpTaste(profile: TasteProfile, track: Track, kind: TasteKind): TasteProfile {
  const next: TasteProfile = {
    artists: { ...profile.artists },
    languages: { ...profile.languages },
    plays: profile.plays,
  };
  const weight = WEIGHTS[kind];
  for (const name of artistNames(track)) {
    const key = tasteKey(name);
    if (!key) continue;
    const value = (next.artists[key] || 0) + weight;
    if (value <= 0) delete next.artists[key];
    else next.artists[key] = value;
  }
  const language = trackLanguage(track);
  if (language) {
    const value = (next.languages[language] || 0) + weight;
    if (value <= 0) delete next.languages[language];
    else next.languages[language] = value;
  }
  if (kind === 'played') next.plays += 1;
  return next;
}

export function dominantLanguage(profile: TasteProfile | null | undefined): string {
  if (!profile || profile.plays < 3) return '';
  let best = '';
  let bestScore = 0;
  let total = 0;
  for (const [language, score] of Object.entries(profile.languages)) {
    total += score;
    if (score > bestScore) {
      best = language;
      bestScore = score;
    }
  }
  if (!best || total <= 0 || bestScore / total < 0.4) return '';
  return best;
}

/**
 * Rank radio candidates for this listener: same artist as the seed and the
 * listener's dominant language first, then artists they actually play/like.
 */
type PreferenceHint = Partial<
  Pick<PersonalizationPreferences, 'preferredGenres' | 'preferredLanguages' | 'favoriteArtists'>
>;

const PREFERRED_LANGUAGE_WORDS: Record<string, string[]> = {
  en: ['english'],
  hi: ['hindi', 'bollywood'],
  pa: ['punjabi', 'bhangra'],
  ta: ['tamil'],
  te: ['telugu'],
  es: ['spanish', 'latin'],
  fr: ['french', 'francais'],
  de: ['german', 'deutsch'],
  ja: ['japanese'],
  ko: ['korean', 'k-pop'],
  pt: ['portuguese', 'brazilian'],
  ar: ['arabic'],
  zh: ['chinese', 'mandarin'],
  ru: ['russian'],
  id: ['indonesian'],
  tr: ['turkish'],
};

function normalizeText(text: string): string {
  return (text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

export function scoreCandidate(
  track: Track,
  profile: TasteProfile | null | undefined,
  seed?: Track,
  preferences?: PreferenceHint | null,
): number {
  let score = 0;
  const names = artistNames(track);
  if (seed) {
    const seedNames = new Set(artistNames(seed));
    for (const name of names) {
      if (seedNames.has(name)) score += 5;
    }
    const seedLanguage = trackLanguage(seed);
    const candidateLanguage = trackLanguage(track);
    if (seedLanguage && candidateLanguage === seedLanguage) score += 2;
  }
  if (profile) {
    for (const name of names) {
      score += Math.min(6, profile.artists[tasteKey(name)] || 0);
    }
    const dominant = dominantLanguage(profile);
    if (dominant) {
      const language = trackLanguage(track);
      if (language === dominant) score += 6;
      else if (language) score -= 4;
    }
  }
  if (preferences) {
    const haystack = normalizeText(
      [track.title || '', ...names, track.album?.name || ''].join(' '),
    );
    for (const artist of preferences.favoriteArtists || []) {
      const name = normalizeText(artist.name || '');
      if (name && haystack.includes(name)) score += 4;
    }
    for (const genre of preferences.preferredGenres || []) {
      const value = normalizeText(genre);
      if (value && haystack.includes(value)) score += 2;
    }
    const detected = trackLanguage(track);
    for (const language of preferences.preferredLanguages || []) {
      const words = PREFERRED_LANGUAGE_WORDS[language] || [normalizeText(language)];
      if (
        (detected && words.includes(detected)) ||
        words.some((word) => word && haystack.includes(word))
      ) {
        score += 3;
        break;
      }
    }
  }
  return score;
}

export function rankCandidates(
  tracks: Track[],
  profile: TasteProfile | null | undefined,
  seed?: Track,
  excludeIds?: Set<string>,
  preferences?: PreferenceHint | null,
): Track[] {
  const dominant = dominantLanguage(profile);
  const scored = tracks
    .filter((track) => !excludeIds?.has(track.id))
    .map((track) => ({ track, score: scoreCandidate(track, profile, seed, preferences) }));
  scored.sort((a, b) => b.score - a.score);
  let ordered = scored.map((item) => item.track);
  // When the listener clearly lives in one language, keep continuation in
  // that language if there is enough of it to fill from.
  if (dominant) {
    const matching = ordered.filter((track) => trackLanguage(track) === dominant);
    if (matching.length >= 4) {
      const rest = ordered.filter((track) => trackLanguage(track) !== dominant);
      ordered = [...matching, ...rest];
    }
  }
  return ordered;
}
