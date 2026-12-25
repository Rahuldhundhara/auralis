import { app } from 'electron';
import { spawn, execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DownloadItem, DownloadProgress, LyricsLine, StreamInfo, Track } from '../../shared/types';
import { downloadsDir, ensureDownloadsDir, libraryStore, newId, sessionStore, settingsStore } from './store';
import { innertube } from './innertube';
import { playableVideoId } from './ytm-parse';

const CACHE_TTL_MS = 90 * 60_000;
const STREAM_CACHE_MAX_BYTES = 512 * 1024 * 1024;
const STREAM_CACHE_MAX_FILES = 120;
const STREAM_CACHE_MAX_AGE = 30 * 24 * 60 * 60_000;
const CAPTION_CACHE_TTL_MS = 30 * 60_000;
const CAPTION_CACHE_MAX_ENTRIES = 80;
const FAST_CAPTION_CLIENT = { name: 'IOS', version: '20.10.4', id: '5' } as const;

interface CaptionTrack {
  languageCode?: string;
  kind?: string;
  baseUrl?: string;
  vssId?: string;
}

const captionCache = new Map<string, { at: number; lines: LyricsLine[] }>();

interface CachedStream {
  info: StreamInfo;
  at: number;
}

const streamCache = new Map<string, CachedStream>();
const pendingResolve = new Map<string, Promise<StreamInfo>>();
const cacheTasks = new Map<string, Promise<string | null>>();
const active = new Map<string, ReturnType<typeof spawn>>();
const pausedDownloads = new Set<string>();
interface ActiveCacheTask {
  trackId: string;
  child?: ChildProcess;
  cancelled: boolean;
}
let activeCacheTask: ActiveCacheTask | null = null;
/** Invalidating a track must stop an older async resolve from re-warming it. */
let streamGeneration = 0;
let cachedYtdlpVersion: string | undefined;
let cachedFfmpegAvailable: boolean | undefined;

/** Private, disposable audio cache used to make next-track starts local. */
export function streamCacheDir(): string {
  return path.join(app.getPath('userData'), 'stream-cache');
}

export function resourcesBinDir(): string {
  if (app?.isPackaged) return path.join(process.resourcesPath, 'bin');
  return path.join(app?.getAppPath?.() || process.cwd(), 'resources', 'bin');
}

let cachedYtdlpPath: string | undefined;
let ytdlpStageTask: Promise<string> | undefined;

/**
 * Copy yt-dlp into the writable user-data directory in the background. The
 * bundled binary is 70+ MB, so doing this synchronously inside the first
 * playback request added several seconds to the first song after a fresh
 * install. Playback can use the bundled copy immediately while this runs.
 */
export function stageYtdlp(): Promise<string> {
  if (process.platform === 'win32') {
    const exe = 'yt-dlp.exe';
    const bundled = path.join(resourcesBinDir(), exe);
    return Promise.resolve(fs.existsSync(bundled) ? bundled : exe);
  }
  if (cachedYtdlpPath) return Promise.resolve(cachedYtdlpPath);
  if (ytdlpStageTask) return ytdlpStageTask;

  const exe = 'yt-dlp';
  const bundled = path.join(resourcesBinDir(), exe);
  ytdlpStageTask = (async () => {
    const user = path.join(app.getPath('userData'), 'bin', exe);
    if (fs.existsSync(user)) {
      fs.chmodSync(user, 0o755);
      cachedYtdlpPath = user;
      return user;
    }
    if (!fs.existsSync(bundled)) {
      cachedYtdlpPath = exe;
      return exe;
    }
    await fs.promises.mkdir(path.dirname(user), { recursive: true });
    // Copy to a temporary name and rename atomically. ytdlpPath() may be
    // called while this is in progress; it must never execute a half-written
    // binary. Use the async FS API so the main process can keep serving the
    // renderer while the 70+ MB binary is being copied.
    const temporary = `${user}.${process.pid}.tmp`;
    try {
      await fs.promises.copyFile(bundled, temporary);
      await fs.promises.chmod(temporary, 0o755);
      await fs.promises.rename(temporary, user);
      cachedYtdlpPath = user;
      return user;
    } catch (error) {
      await fs.promises.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  })().catch((error) => {
    console.warn('[auralis] could not stage yt-dlp in userData; using bundled copy', error);
    ytdlpStageTask = undefined;
    const fallback = fs.existsSync(bundled) ? bundled : exe;
    cachedYtdlpPath = fallback;
    return fallback;
  });
  return ytdlpStageTask;
}

/**
 * Linux packages mount the app read-only (AppImage) or install it under /opt
 * (deb). Use the writable copy when it is ready, otherwise keep playback
 * moving with the bundled executable. Windows keeps using the bundled
 * executable exactly as before.
 */
export function ytdlpPath(): string {
  if (process.platform === 'win32') {
    const exe = 'yt-dlp.exe';
    const bundled = path.join(resourcesBinDir(), exe);
    return fs.existsSync(bundled) ? bundled : exe;
  }

  if (cachedYtdlpPath) return cachedYtdlpPath;
  const exe = 'yt-dlp';
  const bundled = path.join(resourcesBinDir(), exe);
  try {
    const user = path.join(app.getPath('userData'), 'bin', exe);
    if (fs.existsSync(user)) {
      fs.chmodSync(user, 0o755);
      cachedYtdlpPath = user;
      return user;
    }
  } catch (error) {
    console.warn('[auralis] could not read staged yt-dlp; using bundled copy', error);
  }
  return fs.existsSync(bundled) ? bundled : exe;
}

/** Warm the staged binary and Python runtime while the app is idle. */
export function warmupStreams(): void {
  void stageYtdlp()
    .then(() => runYtdlp(['--version'], 10_000))
    .then(({ stdout }) => {
      cachedYtdlpVersion = stdout.trim().split(/\r?\n/)[0] || undefined;
    })
    .catch(() => {
      // Warmup is best-effort.
    });
  const ffmpeg = ffmpegPath();
  if (ffmpeg) {
    void new Promise<boolean>((resolve) => {
      execFile(ffmpeg, ['-version'], { timeout: 5000, windowsHide: true }, (error) => resolve(!error));
    }).then((available) => {
      cachedFfmpegAvailable = available;
    });
  }
}

export function knownYtdlpVersion(): string | undefined {
  return cachedYtdlpVersion;
}

export function knownFfmpegAvailable(): boolean {
  return cachedFfmpegAvailable ?? false;
}

export function ffmpegPath(): string | null {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const bundled = path.join(resourcesBinDir(), exe);
  return fs.existsSync(bundled) ? bundled : exe;
}

function cookieFile(): string | null {
  const cookie = sessionStore.cookie;
  if (!cookie) return null;
  const lines = ['# Netscape HTTP Cookie File', '# Generated by Auralis'];
  for (const part of cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name || /[\r\n]/.test(name) || /[\r\n]/.test(value)) continue;
    lines.push(`.youtube.com\tTRUE\t/\tTRUE\t${Math.floor(Date.now() / 1000) + 86400}\t${name}\t${value}`);
  }
  let dir = os.tmpdir();
  try {
    dir = path.join(app.getPath('userData'), 'tmp');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    // fall back to the OS temp directory when userData is unavailable
  }
  const file = path.join(dir, `auralis-cookies-${crypto.randomUUID()}.txt`);
  fs.writeFileSync(file, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  return file;
}

function commonArgs(useCookies = true): string[] {
  const args: string[] = ['--no-warnings', '--no-playlist'];
  const settings = settingsStore.get();
  if (useCookies) {
    const cookies = cookieFile();
    if (cookies) args.push('--cookies', cookies);
  }
  if (settings.proxy?.trim()) args.push('--proxy', settings.proxy.trim());
  return args;
}

function qualityFormat(quality: string): string {
  switch (quality) {
    case 'high':
      // Caps are real: do not silently fall back to a higher-bitrate stream.
      return 'bestaudio[abr<=256]';
    case 'medium':
      return 'bestaudio[abr<=192]';
    case 'low':
      return 'bestaudio[abr<=128]';
    case 'best':
    case 'auto':
    default:
      // Let yt-dlp choose the highest available audio stream instead of
      // preferring a lower-bitrate m4a fallback.
      return 'bestaudio/best';
  }
}

const FAST_PLAYER_CLIENTS = [
  { name: 'ANDROID', version: '20.10.38', id: '3' },
  { name: 'IOS', version: '20.10.4', id: '5' },
] as const;

function bitrateCap(quality: string): number {
  if (quality === 'high') return 256_000;
  if (quality === 'medium') return 192_000;
  if (quality === 'low') return 128_000;
  return Number.POSITIVE_INFINITY;
}

interface FastFormat {
  itag?: number;
  mimeType?: string;
  bitrate?: number;
  url?: string;
  drmFamilies?: unknown;
}

function pickAudioFormat(adaptive: FastFormat[], formats: FastFormat[], quality: string): FastFormat | undefined {
  const candidates = [...adaptive, ...formats].filter(
    (format) =>
      typeof format.url === 'string' &&
      /^audio\//.test(format.mimeType || '') &&
      !format.drmFamilies,
  );
  if (!candidates.length) return undefined;
  const cap = bitrateCap(quality);
  const eligible = candidates.filter((format) => (format.bitrate || 0) <= cap);
  const pool = eligible.length ? eligible : candidates;
  // WebM/Opus carries its headers at the start, so playback can begin from
  // the first fast range without waiting for the file's tail.
  const rank = (format: FastFormat) => (/audio\/webm/i.test(format.mimeType || '') ? 0 : 1);
  return pool.sort((a, b) => rank(a) - rank(b) || (b.bitrate || 0) - (a.bitrate || 0))[0];
}

/**
 * YouTube's player endpoint returns signed stream URLs in a few hundred
 * milliseconds, while spawning yt-dlp costs several seconds. Try the mobile
 * clients in order, then fall back to yt-dlp if YouTube withholds URLs for
 * this video or session.
 */
async function fastPlayerUrl(
  videoId: string,
  quality = 'auto',
): Promise<{ url: string; format: string; itag?: number } | undefined> {
  const request = async (client: (typeof FAST_PLAYER_CLIENTS)[number]) => {
    const data = await innertube.request(
      'player',
      {
        videoId,
        playbackContext: {
          contentPlaybackContext: {
            signatureTimestamp: 20000,
            html5Preference: 'HTML5_PREF_WANTS',
          },
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      { login: false, client, timeoutMs: 3_500 },
    );
    const adaptive = (data?.streamingData?.adaptiveFormats || []) as FastFormat[];
    const progressive = (data?.streamingData?.formats || []) as FastFormat[];
    const format = pickAudioFormat(adaptive, progressive, quality);
    if (!format?.url) throw new Error('No direct stream URL.');
    const mime = format.mimeType || '';
    return {
      url: format.url,
      format: mime.includes('/') ? mime.split('/')[1].split(';')[0] : 'audio',
      itag: format.itag,
    };
  };
  // Try Android first: it exposes WebM/Opus and accepts an immediate first
  // range. IOS is a fallback for tracks where Android's formats are withheld.
  for (const client of FAST_PLAYER_CLIENTS) {
    try {
      return await request(client);
    } catch {
      // try the next client
    }
  }
  return undefined;
}

interface FallbackEntry {
  at: number;
  task?: Promise<string | undefined>;
  url?: string;
  retry: () => Promise<string | undefined>;
  trackId: string;
  quality: string;
}

const fallbackStreams = new Map<string, FallbackEntry>();

function ensureFallbackTask(entry: FallbackEntry): Promise<string | undefined> {
  if (entry.url) return Promise.resolve(entry.url);
  if (entry.task) return entry.task;
  let task: Promise<string | undefined>;
  task = entry
    .retry()
    .then((url) => {
      if (url && entry.task === task) entry.url = url;
      return url;
    })
    .catch(() => undefined)
    .finally(() => {
      if (entry.task === task) entry.task = undefined;
      entry.at = Date.now();
    });
  entry.task = task;
  return task;
}

function rememberFallback(
  fastUrl: string,
  retry: () => Promise<string | undefined>,
  trackId: string,
  quality: string,
): Promise<string | undefined> {
  const now = Date.now();
  for (const [url, entry] of fallbackStreams) {
    if (!entry.task && now - entry.at > CACHE_TTL_MS) fallbackStreams.delete(url);
  }
  const entry: FallbackEntry = { at: now, retry, trackId, quality };
  fallbackStreams.set(fastUrl, entry);
  // Begin extraction immediately so the full-range URL is normally ready
  // long before the fast URL's first 1 MB chunk runs out.
  return ensureFallbackTask(entry);
}

/** Cap how long a media request waits for a background yt-dlp extraction. */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/**
 * Fast player URLs are useful for an instant start but YouTube only lets
 * them serve the first ~1 MB range. The media protocol uses the yt-dlp URL
 * for later ranges so playback can continue for the whole track.
 */
export function hasFallbackStream(fastUrl: string): boolean {
  const entry = fallbackStreams.get(fastUrl);
  return Boolean(entry && (entry.url || entry.task || Date.now() - entry.at <= CACHE_TTL_MS));
}

export function fallbackStreamTask(fastUrl: string): Promise<string | undefined> | undefined {
  const entry = fallbackStreams.get(fastUrl);
  if (!entry || Date.now() - entry.at > CACHE_TTL_MS) return undefined;
  return ensureFallbackTask(entry);
}

export async function fallbackStreamUrl(fastUrl: string): Promise<string | undefined> {
  const entry = fallbackStreams.get(fastUrl);
  if (!entry) return undefined;
  return ensureFallbackTask(entry);
}

export async function refreshFallbackStream(
  fastUrl: string,
  timeoutMs: number,
  shouldStop?: () => boolean,
): Promise<string | undefined> {
  const entry = fallbackStreams.get(fastUrl);
  if (!entry) return undefined;
  // A 401/403/410 from the signed URL means it rotated or expired. Drop it
  // and let the next extractor attempt replace it without ending playback.
  entry.url = undefined;
  entry.task = undefined;
  entry.at = Date.now();
  return waitForFallbackStream(fastUrl, timeoutMs, shouldStop);
}

/**
 * Wait for the full-range fallback URL, retrying extraction after transient
 * network failures. Playback can keep consuming the buffered fast chunk
 * while this waits, so a slow retry must never tear down the stream early.
 */
export async function waitForFallbackStream(
  fastUrl: string,
  timeoutMs: number,
  shouldStop?: () => boolean,
): Promise<string | undefined> {
  const entry = fallbackStreams.get(fastUrl);
  if (!entry) return undefined;
  const deadline = Date.now() + timeoutMs;
  let backoff = 300;
  while (!shouldStop?.()) {
    if (entry.url) return entry.url;
    if (Date.now() >= deadline) return undefined;
    const task = ensureFallbackTask(entry);
    const result = await Promise.race([
      task.then((url) => ({ settled: true as const, url })),
      new Promise<{ settled: false }>((resolve) => setTimeout(() => resolve({ settled: false }), 350)),
    ]);
    if (result.settled) {
      if (result.url) return result.url;
      const wait = Math.min(backoff, Math.max(0, deadline - Date.now()));
      if (wait <= 0) return undefined;
      await new Promise((resolve) => setTimeout(resolve, wait));
      backoff = Math.min(backoff * 1.8, 3_000);
    }
  }
  return entry.url;
}

function cancelActiveCache(exceptTrackId?: string): void {
  const current = activeCacheTask;
  if (!current || (exceptTrackId && current.trackId === exceptTrackId)) return;
  current.cancelled = true;
  activeCacheTask = null;
  try {
    current.child?.kill('SIGTERM');
  } catch {
    // The process may already have exited.
  }
}

function runYtdlp(
  args: string[],
  timeoutMs = 90_000,
  onSpawn?: (child: ChildProcess) => void,
): Promise<{ stdout: string; stderr: string }> {
  const cookie = args.includes('--cookies') ? args[args.indexOf('--cookies') + 1] : null;
  return new Promise((resolve, reject) => {
    const child = execFile(
      ytdlpPath(),
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (cookie) fs.rm(cookie, { force: true }, () => {});
        if (error) {
          const detail = (stderr || stdout || error.message || '').trim().split(/\r?\n/).slice(-4).join(' ');
          reject(new Error(detail || 'yt-dlp failed.'));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
    onSpawn?.(child);
  });
}

function safeFileBase(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'track';
}

function cachedAudioFile(trackId: string): string | undefined {
  try {
    const dir = streamCacheDir();
    const base = safeFileBase(trackId);
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith(`${base}.`) && !name.endsWith('.part'))
      .map((name) => {
        const file = path.join(dir, name);
        try {
          const stat = fs.statSync(file);
          return stat.size > 0 ? { file, mtime: stat.mtimeMs } : undefined;
        } catch {
          return undefined;
        }
      })
      .filter((entry): entry is { file: string; mtime: number } => Boolean(entry))
      .sort((a, b) => b.mtime - a.mtime);
    return files[0]?.file;
  } catch {
    return undefined;
  }
}

function removeStreamFiles(trackId: string): void {
  try {
    const dir = streamCacheDir();
    const base = safeFileBase(trackId);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.`)) fs.rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    // The cache folder may not exist yet.
  }
}

function removeStreamPartials(trackId: string): void {
  try {
    const dir = streamCacheDir();
    const base = safeFileBase(trackId);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.`) && name.endsWith('.part')) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
  } catch {
    // The cache folder may not exist yet.
  }
}

async function trimStreamCache(): Promise<void> {
  try {
    const dir = streamCacheDir();
    const names = await fs.promises.readdir(dir);
    const now = Date.now();
    const entries: { file: string; size: number; mtime: number }[] = [];
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const stat = await fs.promises.stat(file);
        const age = now - stat.mtimeMs;
        if ((name.endsWith('.part') && age > 60 * 60_000) || age > STREAM_CACHE_MAX_AGE) {
          await fs.promises.rm(file, { force: true });
          continue;
        }
        // Partial cache files still consume disk and must count toward the
        // quota so skipped tracks cannot accumulate unbounded temp data.
        entries.push({ file, size: stat.size, mtime: stat.mtimeMs });
      } catch {
        // A file can disappear while the cache is being pruned.
      }
    }
    entries.sort((a, b) => b.mtime - a.mtime);
    let total = 0;
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (index >= STREAM_CACHE_MAX_FILES || total + entry.size > STREAM_CACHE_MAX_BYTES) {
        await fs.promises.rm(entry.file, { force: true });
      } else {
        total += entry.size;
      }
    }
  } catch {
    // Cache pruning is best-effort.
  }
}

function removePartialFiles(trackId: string) {
  try {
    const dir = downloadsDir();
    const base = safeFileBase(trackId);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.`) && name.endsWith('.part')) fs.rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    // The folder may not exist yet.
  }
}

function proxyStreamUrl(url: string): string {
  return `auralis-media://stream/${Buffer.from(url, 'utf8').toString('base64url')}`;
}

export class StreamService {
  warmup(): void {
    warmupStreams();
  }

  async resolve(track: Track): Promise<StreamInfo> {
    if (track.localPath) {
      if (fs.existsSync(track.localPath)) {
        return {
          url: `auralis-media://local/${encodeURIComponent(track.localPath)}`,
          format: path.extname(track.localPath).replace('.', '') || 'audio',
          title: track.title,
          duration: track.duration,
          localPath: track.localPath,
        };
      }
      // A download was marked done but the file is gone — fail clearly
      // instead of silently falling back to an online stream.
      if (track.source === 'download') {
        throw new Error('Downloaded file not found. Re-download it from Downloads.');
      }
    }
    const cachedFile = cachedAudioFile(track.id);
    if (cachedFile) {
      return {
        url: `auralis-media://local/${encodeURIComponent(cachedFile)}`,
        format: path.extname(cachedFile).replace('.', '') || 'audio',
        title: track.title,
        duration: track.duration,
        quality: settingsStore.get().audioQuality,
      };
    }
    const quality = settingsStore.get().audioQuality;
    const key = `${track.id}:${quality}`;
    const cached = streamCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.info;
    const pending = pendingResolve.get(key);
    if (pending) return pending;

    const generation = streamGeneration;
    const task = this.resolveRemote(track, quality)
      .then((info) => {
        if (generation === streamGeneration) streamCache.set(key, { info, at: Date.now() });
        return info;
      })
      .finally(() => {
        if (pendingResolve.get(key) === task) pendingResolve.delete(key);
      });
    pendingResolve.set(key, task);
    return task;
  }

  private async resolveRemote(track: Track, quality: string): Promise<StreamInfo> {
    const videoId = playableVideoId(track.id) || track.id;
    const fast = await fastPlayerUrl(videoId, quality);
    let url: string;
    let format = 'audio';
    if (fast) {
      // The proxy switches to this full-range URL after the first fast chunk.
      // Ask yt-dlp for the same format so the codec/container does not change
      // halfway through playback. Start immediately; weave retries so a slow
      // network does not turn a buffered track into a mid-song stop.
      const fallbackFormat = fast.itag ? String(fast.itag) : qualityFormat(quality);
      rememberFallback(
        fast.url,
        () => this.extractUrl(track, fallbackFormat, 7_000, 4).catch(() => undefined),
        track.id,
        quality,
      );
      url = fast.url;
      format = fast.format;
    } else {
      url = await this.extractUrl(track, qualityFormat(quality), 30_000);
      try {
        const mime = new URL(url).searchParams.get('mime');
        if (mime?.includes('/')) format = mime.split('/')[1].split(';')[0];
      } catch {
        // keep generic format
      }
    }
    return {
      url: proxyStreamUrl(url),
      format,
      quality,
      title: track.title,
      duration: track.duration,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };
  }

  /** Ask yt-dlp for a direct audio URL. */
  private async extractUrl(
    track: Track,
    format: string,
    timeoutMs: number,
    attemptLimit = 4,
  ): Promise<string> {
    const base = [
      '--socket-timeout',
      '10',
      '--retries',
      '2',
      '--fragment-retries',
      '2',
      '-f',
      format,
      '-g',
      `https://music.youtube.com/watch?v=${encodeURIComponent(playableVideoId(track.id) || track.id)}`,
    ];
    let lastError: Error | undefined;
    // Saved cookies can go stale after a YouTube session rotation. When that
    // happens yt-dlp sees a restricted format list, so retry the same request
    // anonymously before giving up on the track.
    const attempts = [
      { args: [] as string[], cookies: false },
      { args: ['--extractor-args', 'youtube:player_client=android'], cookies: false },
      { args: [] as string[], cookies: true },
      { args: ['--extractor-args', 'youtube:player_client=android'], cookies: true },
    ];
    for (const attempt of attempts.slice(0, Math.max(1, attemptLimit))) {
      try {
        const { stdout } = await runYtdlp(
          [...commonArgs(attempt.cookies), ...attempt.args, ...base],
          timeoutMs,
        );
        const url = stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => /^https?:\/\//.test(line));
        if (url) return url;
        lastError = new Error('yt-dlp did not return a playable audio URL.');
      } catch (error: any) {
        lastError = error instanceof Error ? error : new Error(String(error));
        // A genuinely unavailable/private video will not succeed with the
        // fallback either; avoid doubling the error latency.
        if (/video is unavailable|video unavailable|removed by the uploader|account.*terminated/i.test(lastError.message)) break;
      }
    }
    throw lastError || new Error('yt-dlp did not return a playable audio URL.');
  }

  async prefetch(track: Track): Promise<void> {
    try {
      await this.resolve(track);
    } catch {
      // Prefetch failures are silent; playback will surface a real error.
    }
  }

  /**
   * Download the next queue item into the private stream cache. The current
   * track keeps streaming immediately; by the time the next track starts its
   * bytes are already local, so track transitions do not expose a network
   * buffering gap. Downloads are deliberately rate-limited so they do not
   * starve the currently playing stream on a slow connection.
   */
  async cache(track: Track): Promise<string | null> {
    if (!track.id || track.localPath) return null;
    const existing = cachedAudioFile(track.id);
    if (existing) return existing;
    const pending = cacheTasks.get(track.id);
    if (pending) return pending;

    // Only one background prefetch may run at a time. Skipping through tracks
    // used to leave several old yt-dlp downloads competing with the current
    // song for bandwidth, which made playback stall mid-track.
    cancelActiveCache(track.id);
    const controller: ActiveCacheTask = { trackId: track.id, cancelled: false };
    activeCacheTask = controller;

    const task = (async () => {
      try {
        const dir = streamCacheDir();
        await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
        const base = safeFileBase(track.id);
        const output = path.join(dir, `${base}.%(ext)s`);
        const args = [
          ...commonArgs(),
          '--socket-timeout',
          '10',
          '--retries',
          '2',
          '--fragment-retries',
          '2',
          '--no-progress',
          '--continue',
          '--limit-rate',
          '32K',
          '-f',
          qualityFormat(settingsStore.get().audioQuality),
          '-o',
          output,
          `https://music.youtube.com/watch?v=${encodeURIComponent(playableVideoId(track.id) || track.id)}`,
        ];
        await runYtdlp(args, 180_000, (child) => {
          controller.child = child;
          if (controller.cancelled) {
            try {
              child.kill('SIGTERM');
            } catch {
              // already exited
            }
          }
        });
        if (controller.cancelled) return null;
        const file = cachedAudioFile(track.id);
        if (file && process.platform !== 'win32') {
          fs.chmodSync(file, 0o600);
        }
        void trimStreamCache();
        return file || null;
      } catch {
        // A cache miss is harmless: resolve() falls back to the live stream.
        if (controller.cancelled) removeStreamPartials(track.id);
        return null;
      } finally {
        if (controller.cancelled) removeStreamPartials(track.id);
        if (activeCacheTask === controller) activeCacheTask = null;
        if (cacheTasks.get(track.id) === task) cacheTasks.delete(track.id);
      }
    })();
    cacheTasks.set(track.id, task);
    return task;
  }

  cancelCache(): void {
    cancelActiveCache();
  }

  invalidate(trackId: string) {
    // A resolve that was already in flight must not repopulate the cache we
    // just cleared, and its background fallback URL is no longer trustworthy.
    streamGeneration += 1;
    for (const key of streamCache.keys()) {
      if (key.startsWith(`${trackId}:`) || key.startsWith(`video:${trackId}`)) streamCache.delete(key);
    }
    for (const key of pendingResolve.keys()) {
      if (key.startsWith(`${trackId}:`) || key.startsWith(`video:${trackId}`)) pendingResolve.delete(key);
    }
    if (activeCacheTask?.trackId === trackId) cancelActiveCache();
    cacheTasks.delete(trackId);
    for (const [url, entry] of fallbackStreams) {
      if (entry.trackId === trackId) fallbackStreams.delete(url);
    }
    // Invalidation must also discard already-cached audio; otherwise the next
    // resolve keeps playing the stale file while metadata/auth changed.
    removeStreamFiles(trackId);
  }

  async ffmpegAvailable(): Promise<boolean> {
    if (cachedFfmpegAvailable !== undefined) return cachedFfmpegAvailable;
    const exe = ffmpegPath();
    if (!exe) return false;
    return new Promise((resolve) => {
      execFile(exe, ['-version'], { timeout: 5000, windowsHide: true }, (error) => {
        cachedFfmpegAvailable = !error;
        resolve(cachedFfmpegAvailable);
      });
    });
  }

  async ytdlpVersion(): Promise<string | undefined> {
    if (cachedYtdlpVersion) return cachedYtdlpVersion;
    try {
      const { stdout } = await runYtdlp(['--version'], 15_000).catch(() => ({ stdout: '' }));
      cachedYtdlpVersion = stdout.trim().split(/\r?\n/)[0] || undefined;
      return cachedYtdlpVersion;
    } catch {
      return undefined;
    }
  }

  async update(): Promise<string> {
    await stageYtdlp();
    const { stdout, stderr } = await runYtdlp(['-U'], 180_000);
    return (stdout || stderr).trim() || 'yt-dlp is up to date.';
  }

  /** Downloads auto/manual captions and converts the VTT to extended LRC. */
  async fetchSubtitles(videoId: string, timeoutMs = 120_000, languages?: string[]): Promise<string | null> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auralis-subs-'));
    const order = normalizeCaptionLanguages(languages);
    const args = [
      ...commonArgs(),
      '--skip-download',
      '--write-subs',
      '--write-auto-subs',
      '--sub-langs',
      order.slice(0, 4).flatMap((lang) => [`${lang}.*`, lang]).join(','),
      '--sub-format',
      'vtt',
      '-o',
      path.join(dir, '%(id)s.%(ext)s'),
      `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
    ];
    try {
      await runYtdlp(args, timeoutMs);
      const files = fs.readdirSync(dir).filter((name) => name.endsWith('.vtt'));
      if (!files.length) return null;
      // yt-dlp writes one file per requested/available language. Pick the
      // highest-priority language instead of whatever directory order gives.
      const rankFile = (name: string): number => {
        const stem = name.replace(/\.vtt$/i, '');
        const tokens = stem.split('.');
        for (let index = 0; index < order.length; index += 1) {
          if (tokens.some((token) => captionLanguageRank(token, [order[index]]) === 0)) return index;
        }
        return order.length + 1;
      };
      files.sort((a, b) => rankFile(a) - rankFile(b) || a.localeCompare(b));
      const vtt = fs.readFileSync(path.join(dir, files[0]), 'utf8');
      return vttToLrc(vtt);
    } catch {
      return null;
    } finally {
      fs.rm(dir, { recursive: true, force: true }, () => {});
    }
  }

  /**
   * JSON3 captions carry a `tOffsetMs` for every word. VTT discards that
   * information, so read the raw caption URL and keep the real boundaries.
   */
  async fetchWordCaptions(
    videoId: string,
    timeoutMs = 60_000,
    languages?: string[],
  ): Promise<LyricsLine[]> {
    const order = normalizeCaptionLanguages(languages);
    const key = captionCacheKey(videoId, order);
    const cached = captionCache.get(key);
    if (cached && Date.now() - cached.at < CAPTION_CACHE_TTL_MS) {
      return cloneCaptionLines(cached.lines);
    }

    // Innertube's player response already exposes the exact-video caption
    // track. Fetching it through the mobile client takes a few hundred
    // milliseconds, while spawning yt-dlp costs several seconds — long enough
    // for a fuzzy catalogue match to win the race and highlight the wrong
    // line. Fast path first; yt-dlp remains the compatibility fallback.
    const fast = await fetchFastWordCaptions(videoId, timeoutMs, order);
    if (fast !== null) {
      cacheCaptionLines(key, fast);
      return cloneCaptionLines(fast);
    }

    try {
      const { stdout } = await runYtdlp(
        [
          ...commonArgs(false),
          '--skip-download',
          '--dump-single-json',
          `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        ],
        timeoutMs,
      );
      const info = JSON.parse(stdout) as {
        subtitles?: Record<string, Array<{ ext?: string; url?: string }>>;
        automatic_captions?: Record<string, Array<{ ext?: string; url?: string }>>;
      };
      const entries: Array<{ lang: string; url: string; manual: boolean }> = [];
      const collect = (
        map: Record<string, Array<{ ext?: string; url?: string }>> | undefined,
        manual: boolean,
      ) => {
        if (!map) return;
        for (const [lang, tracks] of Object.entries(map)) {
          const url = (tracks || []).find((entry) => entry.ext === 'json3' && entry.url)?.url;
          if (url) entries.push({ lang, url, manual });
        }
      };
      collect(info.subtitles, true);
      collect(info.automatic_captions, false);
      // Prefer the requested/song language first; for the same language a
      // manually authored track beats an auto-generated one. Never force an
      // English translation over the original Hindi/Punjabi/etc. captions.
      entries.sort((a, b) => {
        const rankDiff = captionLanguageRank(a.lang, order) - captionLanguageRank(b.lang, order);
        if (rankDiff) return rankDiff;
        if (a.manual !== b.manual) return a.manual ? -1 : 1;
        return a.lang.localeCompare(b.lang);
      });
      const captionUrl = entries[0]?.url;
      if (!captionUrl) {
        cacheCaptionLines(key, []);
        return [];
      }
      const response = await fetch(captionUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json, text/plain, */*' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return [];
      const lines = json3ToLines(await response.json());
      cacheCaptionLines(key, lines);
      return lines;
    } catch {
      return [];
    }
  }

  async download(track: Track, onProgress?: (progress: DownloadProgress) => void): Promise<DownloadItem> {
    const lib = libraryStore.get();
    const existing = lib.downloads.find((d) => d.track.id === track.id && d.status === 'done');
    if (existing && fs.existsSync(existing.path)) return existing;
    const inFlight = lib.downloads.find((d) => d.track.id === track.id && d.status === 'downloading');
    if (inFlight) throw new Error('This song is already downloading.');

    const dir = await ensureDownloadsDir();
    const base = safeFileBase(track.id);
    const output = path.join(dir, `${base}.%(ext)s`);
    const args = [
      ...commonArgs(),
      '--newline',
      '--continue',
      ...(process.platform === 'win32' ? ['--windows-filenames'] : []),
      '-f',
      qualityFormat(settingsStore.get().downloadQuality === 'high' ? 'high' : settingsStore.get().downloadQuality),
      '-o',
      output,
      `https://music.youtube.com/watch?v=${encodeURIComponent(playableVideoId(track.id) || track.id)}`,
    ];

    const id = newId('dl');
    const item: DownloadItem = {
      id,
      track,
      path: '',
      format: '',
      quality: settingsStore.get().downloadQuality,
      createdAt: Date.now(),
      status: 'downloading',
      progress: 0,
    };
    libraryStore.update((value) => ({
      ...value,
      downloads: [item, ...value.downloads.filter((d) => d.track.id !== track.id)],
    }));
    onProgress?.({ id, progress: 0, status: 'downloading' });

    const cookie = args.includes('--cookies') ? args[args.indexOf('--cookies') + 1] : null;
    const debug = Boolean(process.env.AURALIS_DEBUG_DOWNLOAD);
    if (debug) console.log('[download] spawn', ytdlpPath(), args);
    return new Promise<DownloadItem>((resolve, reject) => {
      const child = spawn(ytdlpPath(), args, { windowsHide: true });
      active.set(id, child);
      let stderr = '';
      let lastProgress = 0;
      const finish = (status: DownloadItem['status'], error?: string) => {
        active.delete(id);
        if (cookie) fs.rm(cookie, { force: true }, () => {});
        let file = '';
        try {
          file = fs.readdirSync(dir).find((name) => name.startsWith(`${base}.`) && !name.endsWith('.part')) || '';
          if (file) file = path.join(dir, file);
        } catch {
          file = '';
        }
        if (status === 'cancelled') removePartialFiles(track.id);
        const size = file && fs.existsSync(file) ? fs.statSync(file).size : undefined;
        const completed: DownloadItem = {
          ...item,
          path: file,
          format: file ? path.extname(file).replace('.', '') : '',
          size,
          status,
          progress: status === 'done' ? 100 : lastProgress,
          error,
        };
        libraryStore.update((value) => ({
          ...value,
          downloads: value.downloads.map((d) => (d.id === id ? completed : d)),
        }));
        onProgress?.({ id, progress: completed.progress || 0, status, error, path: file });
        if (status === 'done') {
          try {
            if (file && process.platform !== 'win32') fs.chmodSync(file, 0o600);
          } catch {
            // best-effort privacy hardening
          }
          resolve(completed);
        } else if (status === 'paused') resolve(completed);
        else reject(new Error(error || 'Download failed.'));
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        if (debug) console.log('[download] stdout', text.trim().slice(0, 500));
        for (const match of text.matchAll(/\[download\]\s+([\d.]+)%/g)) {
          lastProgress = Number(match[1]);
          onProgress?.({ id, progress: lastProgress, status: 'downloading' });
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        if (debug) console.log('[download] stderr', text.trim().slice(0, 500));
        stderr += text;
        if (stderr.length > 8000) stderr = stderr.slice(-8000);
      });
      child.on('error', (error) => {
        if (debug) console.log('[download] error', error);
        finish('error', error.message);
      });
      child.on('close', (code) => {
        if (debug) console.log('[download] close', code, stderr.slice(-500));
        if (code === 0) finish('done');
        else if (pausedDownloads.has(id)) finish('paused');
        else if (child.killed) finish('cancelled', 'Download cancelled.');
        else finish('error', stderr.trim().split(/\r?\n/).slice(-3).join(' ') || `yt-dlp exited with code ${code}.`);
      });
    });
  }

  cancelDownload(id: string) {
    pausedDownloads.delete(id);
    const child = active.get(id);
    if (child) child.kill();
    active.delete(id);
    const item = libraryStore.get().downloads.find((entry) => entry.id === id);
    if (item) removePartialFiles(item.track.id);
    if (item && (item.status === 'paused' || item.status === 'queued')) {
      libraryStore.update((value) => ({
        ...value,
        downloads: value.downloads.map((entry) =>
          entry.id === id ? { ...entry, status: 'cancelled', error: 'Download cancelled.' } : entry,
        ),
      }));
    }
  }

  pauseDownload(id: string) {
    const child = active.get(id);
    if (!child) {
      const item = libraryStore.get().downloads.find((entry) => entry.id === id);
      if (item?.status === 'queued') {
        libraryStore.update((value) => ({
          ...value,
          downloads: value.downloads.map((entry) =>
            entry.id === id ? { ...entry, status: 'paused' as const } : entry,
          ),
        }));
      }
      return;
    }
    pausedDownloads.add(id);
    child.kill();
    active.delete(id);
  }

  async resumeDownload(id: string, onProgress?: (progress: DownloadProgress) => void): Promise<DownloadItem> {
    const item = libraryStore.get().downloads.find((entry) => entry.id === id);
    if (!item) throw new Error('Download entry not found.');
    pausedDownloads.delete(id);
    return this.download(item.track, onProgress);
  }
}

export const streams = new StreamService();

interface Json3Event {
  tStartMs?: number;
  dDurationMs?: number;
  aAppend?: number;
  segs?: Array<{ utf8?: string; tOffsetMs?: number }>;
}

function cloneCaptionLines(lines: LyricsLine[]): LyricsLine[] {
  return lines.map((line) => ({
    ...line,
    words: line.words?.map((word) => ({ ...word })),
  }));
}

function normalizeCaptionLanguages(languages?: string[]): string[] {
  const out: string[] = [];
  for (const raw of languages || []) {
    const code = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!code) continue;
    const base = code.split('-')[0];
    if (!base || out.includes(base)) continue;
    out.push(base);
  }
  if (!out.includes('en')) out.push('en');
  return out.slice(0, 8);
}

function captionCacheKey(videoId: string, languages: string[]): string {
  return `${videoId}:${languages.join(',')}`;
}

function captionLanguageRank(language: string | undefined, languages: string[]): number {
  const code = String(language || '').toLowerCase().replace(/_/g, '-');
  const base = code.split('-')[0];
  for (let index = 0; index < languages.length; index += 1) {
    const wanted = languages[index];
    if (base === wanted || code === wanted || code.startsWith(`${wanted}-`)) return index * 4;
  }
  return languages.length * 4 + 10;
}

function cacheCaptionLines(key: string, lines: LyricsLine[]): void {
  const now = Date.now();
  for (const [entryKey, entry] of captionCache) {
    if (now - entry.at > CAPTION_CACHE_TTL_MS) captionCache.delete(entryKey);
  }
  while (captionCache.size >= CAPTION_CACHE_MAX_ENTRIES) {
    const oldest = captionCache.keys().next().value;
    if (!oldest) break;
    captionCache.delete(oldest);
  }
  captionCache.set(key, { at: now, lines: cloneCaptionLines(lines) });
}

function pickFastCaptionTrack(tracks: CaptionTrack[], languages: string[]): CaptionTrack | undefined {
  const rank = (track: CaptionTrack): [number, number, string] => {
    const lang = String(track.languageCode || '').toLowerCase();
    const langRank = captionLanguageRank(lang, languages);
    // For the same language a human-authored track is usually cleaner than
    // an auto-generated one. Language still wins so translated auto tracks
    // never replace the song's own script when a native track exists.
    const kindRank = track.kind === 'asr' ? 1 : 0;
    return [langRank, kindRank, lang];
  };
  return tracks
    .filter((track) => typeof track?.baseUrl === 'string' && track.baseUrl)
    .sort((a, b) => {
      const left = rank(a);
      const right = rank(b);
      return left[0] - right[0] || left[1] - right[1] || left[2].localeCompare(right[2]);
    })[0];
}

async function fetchFastWordCaptions(
  videoId: string,
  timeoutMs: number,
  languages: string[],
): Promise<LyricsLine[] | null> {
  const started = Date.now();
  let player: any;
  try {
    player = await innertube.request(
      'player',
      { videoId, contentCheckOk: true, racyCheckOk: true },
      {
        login: false,
        client: FAST_CAPTION_CLIENT,
        timeoutMs: Math.min(3_000, Math.max(1_500, timeoutMs)),
      },
    );
  } catch {
    // Network/API failure: let the yt-dlp fallback try.
    return null;
  }
  const rawTracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  const tracks: CaptionTrack[] = Array.isArray(rawTracks) ? rawTracks : [];
  if (!tracks.length) return [];
  const track = pickFastCaptionTrack(tracks, languages);
  if (!track?.baseUrl) return null;
  try {
    const url = new URL(track.baseUrl);
    url.searchParams.set('fmt', 'json3');
    const remaining = Math.max(1_500, Math.min(5_000, timeoutMs - (Date.now() - started)));
    const response = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json, text/plain, */*' },
      signal: AbortSignal.timeout(remaining),
    });
    if (!response.ok) return null;
    const raw = await response.text();
    if (!raw.trim()) return null;
    let json: any;
    try {
      json = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(json?.events)) return null;
    return json3ToLines(json);
  } catch {
    return null;
  }
}

/** Convert YouTube JSON3 caption events into lines with real word timings. */
export function json3ToLines(json: unknown): LyricsLine[] {
  const events = Array.isArray((json as { events?: unknown })?.events)
    ? ((json as { events: Json3Event[] }).events)
    : [];
  const lines: LyricsLine[] = [];
  for (const event of events) {
    const segments = (event.segs || []).filter((seg) => typeof seg.utf8 === 'string');
    if (!segments.length) continue;
    const startMs = Number(event.tStartMs || 0);
    const durationMs = Number(event.dDurationMs || 0);
    const rawLine = segments
      .map((segment) => String(segment.utf8 || '').replace(/\u200b/g, ''))
      .join('');
    const lineText = rawLine.replace(/\s+/g, ' ').trim();
    if (!lineText) continue;
    const words: NonNullable<LyricsLine['words']> = [];
    let cursor = 0;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      const raw = String(segment.utf8 || '').replace(/\u200b/g, '');
      const text = raw.trim();
      if (!text) continue;
      const start = startMs + Number(segment.tOffsetMs || 0);
      // Caption segments often omit tOffsetMs on punctuation/spacing cues.
      // Use the next *timed* segment instead of dropping this word's end.
      let end = startMs + durationMs;
      for (let next = index + 1; next < segments.length; next += 1) {
        const offset = segments[next]?.tOffsetMs;
        if (Number.isFinite(offset)) {
          end = startMs + Number(offset);
          break;
        }
      }
      if (!(end > start)) end = start + 80;
      if (!(end > start)) continue;
      // `space` describes the boundary after this word, matching the LRC
      // word model. Derive it from the full caption text so "If I" does not
      // become "IfI" when the leading space lives on the next segment.
      let space = false;
      const found = lineText.indexOf(text, cursor);
      if (found >= 0) {
        cursor = found + text.length;
        space = lineText[cursor] === ' ';
      } else {
        const nextRaw = segments.slice(index + 1).find((entry) => String(entry.utf8 || '').trim())?.utf8;
        space = /\s$/.test(raw) || /^\s/.test(String(nextRaw || ''));
      }
      words.push({
        text,
        start: Math.max(0, start) / 1000,
        end: Math.max(0, end) / 1000,
        space: space || undefined,
      });
    }
    if (!words.length) continue;
    lines.push({ time: Math.max(0, startMs) / 1000, text: lineText, words });
  }
  const sorted = lines.sort((a, b) => a.time - b.time);
  return sorted.filter((line, index) => index === 0 || line.time > sorted[index - 1].time);
}

function vttToLrc(vtt: string): string | null {
  const cues: { time: number; text: string }[] = [];
  const timeRe = /(\d{2}):(\d{2}):(\d{2})[.,](\d{3})\s+-->/;
  const blocks = vtt.replace(/\r\n/g, '\n').split(/\n{2,}/);
  let previous = '';
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
    const timeIndex = lines.findIndex((line) => timeRe.test(line));
    if (timeIndex < 0) continue;
    const match = lines[timeIndex].match(timeRe);
    if (!match) continue;
    const time = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
    const text = lines
      .slice(timeIndex + 1)
      .filter((line) => !/^(NOTE|STYLE|REGION)\b/.test(line))
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text === previous) continue;
    previous = text;
    cues.push({ time, text });
  }
  if (!cues.length) return null;
  return cues
    .map(({ time, text }) => {
      const minutes = Math.floor(time / 60);
      const seconds = Math.floor(time % 60);
      const millis = Math.round((time % 1) * 1000);
      return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}]${text}`;
    })
    .join('\n');
}
