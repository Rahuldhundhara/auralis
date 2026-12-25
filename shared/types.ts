// Shared domain types for the Auralis main process, preload bridge and renderer.

export type ItemType =
  | 'song'
  | 'video'
  | 'album'
  | 'single'
  | 'ep'
  | 'artist'
  | 'playlist'
  | 'podcast'
  | 'episode'
  | 'profile'
  | 'mood';

export interface Thumbnail {
  url: string;
  width?: number;
  height?: number;
}

export interface ArtistRef {
  id?: string;
  name: string;
  /** Resolved from YouTube Music at taste-selection time so Home never has to
   *  re-search for a picture the user already picked. */
  thumbnail?: string;
}

export interface AlbumRef {
  id?: string;
  name: string;
}

export interface Track {
  id: string;
  type: 'song' | 'video' | 'episode';
  title: string;
  artists: ArtistRef[];
  album?: AlbumRef;
  /** Duration in seconds. */
  duration: number;
  thumbnail?: string;
  explicit?: boolean;
  isVideo?: boolean;
  playlistId?: string;
  setVideoId?: string;
  libraryAddToken?: string;
  libraryRemoveToken?: string;
  /** Absolute path of a downloaded/local file. */
  localPath?: string;
  source?: 'youtube' | 'download' | 'local';
  /** Radio/automix tracks have no stable album context. */
  radio?: boolean;
  /** Song this track was started from (for radio queues). */
  seedVideoId?: string;
}

export interface Card {
  type: ItemType;
  id: string;
  title: string;
  subtitle?: string;
  thumbnail?: string;
  round?: boolean;
  explicit?: boolean;
  browseId?: string;
  params?: string;
  /** Optional tint for mood/genre navigation tiles. */
  color?: string;
  trackCount?: number;
  year?: string;
  artists?: ArtistRef[];
  /** Present when the card itself is a playable song (quick picks etc.). */
  track?: Track;
  /** Optional small label on the artwork, e.g. "What's HOT!". */
  badge?: string;
}

export interface Shelf {
  title?: string;
  subtitle?: string;
  items: Card[];
  browseId?: string;
  params?: string;
  /** Raw endpoint for "See all" (browse or watch playlist). */
  endpoint?: NavEndpoint;
  /** Chart-backed songs are video-sourced but must stay visible in their row. */
  allowVideoTracks?: boolean;
  /** Optional scope for section-specific styling. */
  className?: string;
  /** Optional override for the "See all" action label. */
  seeAllLabel?: string;
  style?: 'carousel' | 'list' | 'grid' | 'chips';
}

export interface PageHeader {
  type: 'album' | 'playlist' | 'artist' | 'podcast' | 'generic';
  id?: string;
  browseId?: string;
  playlistId?: string;
  title: string;
  subtitle?: string;
  description?: string;
  thumbnail?: string;
  round?: boolean;
  meta?: string[];
  trackCount?: number;
  duration?: number;
  year?: string;
  author?: { name: string; id?: string; thumbnail?: string };
  /** Tokens used by like/subscribe menus on the header. */
  libraryAddToken?: string;
  libraryRemoveToken?: string;
  subscribe?: boolean;
  subscribed?: boolean;
}

export interface NavEndpoint {
  browseId?: string;
  params?: string;
  videoId?: string;
  playlistId?: string;
  playlistSetVideoId?: string;
  index?: number;
  query?: string;
  continuation?: string;
}

export interface Chip {
  title: string;
  endpoint?: NavEndpoint;
  selected?: boolean;
  /** Some chips (for example a podcast's "Latest" sort) open a menu instead of reloading directly. */
  menu?: { title: string; endpoint?: NavEndpoint; selected?: boolean }[];
}

export interface BrowsePage {
  header?: PageHeader;
  shelves: Shelf[];
  continuation?: string;
  /** chips for explore/library */
  chips?: Chip[];
}

export interface SearchResults {
  top?: Card;
  songs: Track[];
  videos: Track[];
  albums: Card[];
  artists: Card[];
  playlists: Card[];
  podcasts: Card[];
  episodes: Track[];
  profiles: Card[];
  continuation?: string;
}

export interface SearchSuggestion {
  text: string;
  fromHistory?: boolean;
}

export interface NextResult {
  title?: string;
  tracks: Track[];
  currentIndex?: number;
  lyricsEndpoint?: NavEndpoint;
  relatedEndpoint?: NavEndpoint;
  continuation?: string;
  endpoint?: NavEndpoint;
}

export interface AccountInfo {
  name: string;
  email?: string;
  channelHandle?: string;
  thumbnailUrl?: string;
  channelId?: string;
}

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  platform: string;
  userData: string;
  downloadsDir: string;
  ytDlpVersion?: string;
  ffmpegAvailable: boolean;
  /** False on Linux desktops without a StatusNotifier/AppIndicator host. */
  trayAvailable: boolean;
}

export type ThemeMode = 'dark' | 'light' | 'black' | 'system';
export type AudioQuality = 'auto' | 'high' | 'medium' | 'low' | 'best';

export interface EqSettings {
  enabled: boolean;
  /** 10 bands, dB gain -12..12. */
  bands: number[];
  preamp: number;
  /** Low-shelf bass boost in dB, -12..12. */
  bassBoost: number;
}

export interface LastFmSettings {
  enabled: boolean;
  apiKey: string;
  apiSecret: string;
  sessionKey: string;
  username: string;
  scrobble: boolean;
  nowPlaying: boolean;
}

export interface DiscordSettings {
  enabled: boolean;
  appId: string;
  showButtons: boolean;
}

export interface TranslationSettings {
  enabled: boolean;
  provider: 'google' | 'deepl' | 'openai';
  targetLanguage: string;
  deeplApiKey: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
}

/** ACRCloud's humming engine recognises sung/hummed melodies. Optional: when
 *  credentials are absent Auralis falls back to the on-device Shazam
 *  fingerprint for recorded audio. */
export interface RecognitionSettings {
  acrcloudHost: string;
  acrcloudAccessKey: string;
  acrcloudAccessSecret: string;
}

export interface Settings {
  theme: ThemeMode;
  accent: string;
  language: string;
  region: string;
  startPage: 'home' | 'explore' | 'library';
  audioQuality: AudioQuality;
  volume: number;
  muted: boolean;
  normalize: boolean;
  crossfadeSec: number;
  gapless: boolean;
  eq: EqSettings;
  playbackRate: number;
  skipSilence: boolean;
  showLyricsInPlayer: boolean;
  lyricsProviders: string[];
  translation: TranslationSettings;
  recognition: RecognitionSettings;
  /** Ids of notifications the user has already read or dismissed. */
  notificationsRead: string[];
  downloadDir: string;
  downloadQuality: 'best' | 'high' | 'medium';
  autoDownloadLiked: boolean;
  lastfm: LastFmSettings;
  discord: DiscordSettings;
  proxy: string;
  trayEnabled: boolean;
  closeToTray: boolean;
  hardwareAcceleration: boolean;
  scrobbleThreshold: number;
  sidebarCollapsed: boolean;
  personalization: PersonalizationPreferences;
  /** Account whose saved preferences are cached in `personalization`. */
  personalizationOwnerUid?: string;
}

export interface PlaylistCoverFields {
  /** Uploaded custom cover image URL (Firebase Storage download URL). */
  customCover?: string;
  /** Storage object path so replacing/removing can clean up unused files. */
  customCoverPath?: string;
  customCoverHash?: string;
  customCoverType?: string;
  customCoverUpdatedAt?: number;
}

export interface LocalPlaylist extends PlaylistCoverFields {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  tracks: Track[];
  cover?: string;
  /** Optional linked YouTube playlist id. */
  remoteId?: string;
  /** Account that owns this playlist on this device. Empty = legacy/guest. */
  ownerUid?: string;
}

export interface PlaylistImportFailure {
  title: string;
  artist: string;
  reason?: string;
  /** Original source position (0-based) so retries can be merged back in order. */
  index?: number;
  /** Neighboring imported tracks used to restore source order on retry. */
  beforeTrackId?: string;
  afterTrackId?: string;
}

export interface PlaylistImportProgress {
  stage: 'fetching' | 'matching' | 'saving' | 'complete' | 'error';
  playlistName?: string;
  processed: number;
  total?: number;
  imported?: number;
  failed?: number;
  message?: string;
}

export interface PlaylistImportResult {
  playlist: LocalPlaylist;
  imported: number;
  skipped: number;
  total: number;
  failed: PlaylistImportFailure[];
}

export interface DownloadItem {
  id: string;
  track: Track;
  path: string;
  format: string;
  quality: string;
  size?: number;
  createdAt: number;
  status: 'queued' | 'downloading' | 'paused' | 'done' | 'error' | 'cancelled';
  progress?: number;
  error?: string;
}

export interface PlayEvent {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  playedAt: number;
  completed: boolean;
}

export interface LibraryData {
  liked: Track[];
  playlists: LocalPlaylist[];
  recent: Track[];
  events: PlayEvent[];
  downloads: DownloadItem[];
  savedAlbums: Card[];
  savedArtists: Card[];
  searchHistory: string[];
}

export interface SessionState {
  hasCookies: boolean;
  account?: AccountInfo;
  visitorData?: string;
  authUser: string;
}

export interface StreamInfo {
  url: string;
  /** Direct media URL expires quickly; metadata is used for debugging. */
  expiresAt?: number;
  format: string;
  quality?: string;
  title?: string;
  duration?: number;
  localPath?: string;
}

export interface LyricsLine {
  time: number;
  /** Provider-supplied end of the line. Used to stop the highlight on time. */
  end?: number;
  text: string;
  words?: { text: string; start: number; end: number; space?: boolean }[];
  translation?: string;
  romanized?: string;
  agent?: string;
  background?: boolean;
}

export interface LyricsResult {
  provider: string;
  synced: boolean;
  lines: LyricsLine[];
  raw: string;
  /** True when most lines carry real provider word boundaries. */
  wordTimed?: boolean;
  wordTimedLineCount?: number;
}

export interface DownloadProgress {
  id: string;
  progress: number;
  status: DownloadItem['status'];
  error?: string;
  path?: string;
}

export interface LastFmState {
  configured: boolean;
  authenticated: boolean;
  username?: string;
}

export interface TranslationResult {
  lines: string[];
  provider: string;
}

export interface PersonalizationPreferences {
  onboardingCompleted: boolean;
  /** Music language codes chosen on the first onboarding step. */
  preferredLanguages: string[];
  preferredGenres: string[];
  favoriteArtists: ArtistRef[];
  uiLanguage: string;
}

export interface RecognizeResult {
  title: string;
  artist: string;
  album?: string;
  coverArt?: string;
  genre?: string;
  releaseDate?: string;
  shazamUrl?: string;
  youtubeVideoId?: string;
  lyrics?: string;
  /** Which recognition method produced the match. */
  matchedBy?: 'fingerprint' | 'humming' | 'lyrics';
}

export interface ApiErrorShape {
  message: string;
  code?: string;
}

export interface UpdateInfo {
  version: string;
  tag: string;
  name: string;
  notes: string;
  assetName: string;
  assetUrl: string;
  assetSize: number;
  /** SHA-256 digest published by GitHub for the release asset, when present. */
  digest?: string;
}

export interface UpdateProgress {
  received: number;
  total: number;
  done: boolean;
}

export type Unsubscribe = () => void;
