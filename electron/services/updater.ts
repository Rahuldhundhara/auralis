import { app, net } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateInfo, UpdateProgress, UpdaterState } from '../../shared/types';
import { userDataDir } from './store';

const GITHUB_REPO = 'Rahuldhundhara/auralis';
const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=100`;
const SKIP_MS = 24 * 60 * 60 * 1000;
const CHECK_CACHE_MS = 60 * 1000;
const MAX_NOTES = 6000;

interface GithubAsset {
  name: string;
  size: number;
  browser_download_url: string;
  digest?: string | null;
}

interface GithubRelease {
  tag_name: string;
  name: string | null;
  body: string | null;
  published_at: string;
  draft: boolean;
  prerelease: boolean;
  assets: GithubAsset[];
}

interface ReleaseInfo {
  version: string;
  name: string;
  notes: string;
  publishedAt: string;
  setup: GithubAsset;
  portable: GithubAsset | null;
  sums: GithubAsset | null;
  hashes: Record<string, string>;
}

interface SkipRecord {
  version?: string;
  until?: number;
}

function parseVersion(value: string): number[] | null {
  const match = String(value || '')
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index];
  }
  return false;
}

function assetVersion(name: string, prefix: string): string | null {
  const match = name.match(new RegExp(`^${prefix}-(\\d+\\.\\d+\\.\\d+)\\.exe$`, 'i'));
  return match ? match[1] : null;
}

function friendlySize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function powershellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

class AppUpdater {
  private listeners = new Set<(state: UpdaterState) => void>();
  private state: UpdaterState;
  private release: ReleaseInfo | null = null;
  private checking: Promise<UpdaterState> | null = null;
  private lastChecked = 0;
  private readyFile: string | null = null;
  private downloadRequest: ReturnType<typeof net.request> | null = null;
  private skip: SkipRecord = {};

  constructor() {
    this.skip = this.readSkip();
    this.state = {
      phase: 'idle',
      currentVersion: app.getVersion(),
      update: null,
      progress: null,
      error: null,
      skippedUntil: typeof this.skip.until === 'number' ? this.skip.until : null,
      skippedVersion: this.skip.version || null,
      mode: this.mode(),
      checkedAt: null,
    };
  }

  onChange(listener: (state: UpdaterState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getState(): UpdaterState {
    return this.state;
  }

  /** Starts the once-per-launch background check. */
  start(): void {
    if (!this.updatesEnabled()) return;
    setTimeout(() => {
      void this.check();
    }, 2600);
    // Long-running sessions should still notice releases published hours later.
    setInterval(() => {
      void this.check();
    }, 4 * 60 * 60 * 1000);
  }

  check(force = false): Promise<UpdaterState> {
    if (this.checking) return this.checking;
    if (!force && Date.now() - this.lastChecked < CHECK_CACHE_MS) {
      return Promise.resolve(this.state);
    }
    this.checking = this.runCheck().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  async download(version: string): Promise<UpdaterState> {
    if (!this.updatesEnabled()) {
      throw new Error('In-app updates are disabled in this development build.');
    }
    const release = this.release;
    if (!release || release.version !== version) {
      throw new Error('This update is no longer available. Check again in a moment.');
    }
    const asset = this.assetForMode(release);
    if (!asset) throw new Error('This release has no Windows installer attached.');

    const directory = this.updatesDir();
    const target = path.join(directory, asset.name);
    if (this.isReadyFile(target, asset.size)) {
      this.readyFile = target;
      this.emit({ phase: 'ready', progress: { percent: 100, transferred: asset.size, total: asset.size, bytesPerSecond: 0 }, error: null });
      return this.state;
    }
    if (this.state.phase === 'downloading') return this.state;

    this.emit({
      phase: 'downloading',
      update: this.updateInfo(release, asset),
      progress: { percent: 0, transferred: 0, total: asset.size, bytesPerSecond: 0 },
      error: null,
    });

    try {
      const computed = await this.fetchToFile(asset.browser_download_url, target, asset.size);
      const size = fs.statSync(target).size;
      if (asset.size > 0 && size !== asset.size) {
        this.removeFile(target);
        throw new Error('The downloaded update is incomplete. Please try again.');
      }
      const expected = await this.expectedHash(asset);
      if (!expected) {
        this.removeFile(target);
        throw new Error('This release does not publish a SHA-256 checksum, so the update was not installed.');
      }
      if (computed.toLowerCase() !== expected.toLowerCase()) {
        this.removeFile(target);
        throw new Error('The downloaded update did not pass its SHA-256 integrity check.');
      }
      this.readyFile = target;
      this.emit({
        phase: 'ready',
        progress: { percent: 100, transferred: asset.size, total: asset.size, bytesPerSecond: 0 },
        error: null,
      });
      console.log(`[updater] downloaded ${asset.name} (${friendlySize(asset.size)})`);
      return this.state;
    } catch (error: any) {
      this.readyFile = null;
      const message = error?.message || 'Download failed.';
      this.emit({ phase: 'error', error: message, progress: null });
      throw error;
    }
  }

  async install(): Promise<void> {
    if (!app.isPackaged) {
      throw new Error('Installing an update is disabled in development builds.');
    }
    if (!this.updatesEnabled()) {
      throw new Error('In-app updates are disabled in this development build.');
    }
    const file = this.readyFile;
    if (!file || !fs.existsSync(file)) {
      throw new Error('No downloaded update is ready to install.');
    }

    try {
      this.emit({ phase: 'installing', error: null });
      await new Promise((resolve) => setTimeout(resolve, 450));

      if (this.mode() === 'portable' && /portable/i.test(path.basename(file))) {
        const target = this.portableExecutable();
        if (!target) throw new Error('Could not find the portable Auralis executable to replace.');
        this.launchPortableSwap(file, target);
        console.log(`[updater] portable update scheduled: ${target}`);
      } else {
        // Mirrors electron-updater's NSIS hand-off: silent per-user install and
        // relaunch once the old process exits. Keep a custom install folder.
        const args = ['--updated', '/S', '--force-run'];
        const installDir = path.dirname(process.execPath);
        if (installDir && !/win-unpacked/i.test(installDir)) args.push(`/D=${installDir}`);
        spawn(file, args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        }).unref();
        console.log(`[updater] installer started: ${file}`);
      }

      setTimeout(() => app.quit(), 600);
    } catch (error: any) {
      const message = error?.message || 'Could not start the installer.';
      this.emit({ phase: 'error', error: message });
      throw error;
    }
  }

  /** Records a 24 hour skip. Once that window expires another skip is refused. */
  snooze(version: string): UpdaterState {
    const current = this.state.update;
    if (!current || current.version !== version) return this.state;
    const now = Date.now();
    if (this.skip.version === version && typeof this.skip.until === 'number') {
      if (now >= this.skip.until) {
        this.emit({ error: 'The 24-hour skip window has ended. This update is required.' });
      }
      // Never extend an existing window; one skip buys exactly 24 hours.
      return this.state;
    }
    this.skip = { version, until: now + SKIP_MS };
    this.writeSkip(this.skip);
    this.emit({
      skippedVersion: version,
      skippedUntil: this.skip.until ?? null,
      error: null,
    });
    return this.state;
  }

  /* ---------------------------------------------------------------------- */
  /* Internals                                                              */
  /* ---------------------------------------------------------------------- */

  private async runCheck(): Promise<UpdaterState> {
    if (!this.updatesEnabled()) {
      this.emit({ phase: 'idle', update: null, error: null });
      return this.state;
    }
    // Never disturb an active download or installer hand-off.
    if (this.state.phase === 'downloading' || this.state.phase === 'installing') return this.state;
    if (!this.state.update) this.emit({ phase: 'checking', error: null, progress: null });
    try {
      const releases = await this.fetchJson<GithubRelease[]>(this.releasesUrl());
      this.lastChecked = Date.now();
      const best = this.pickLatest(releases);

      if (!best || !isNewer(best.version, app.getVersion())) {
        this.release = null;
        this.readyFile = null;
        this.cleanupUpdates();
        if (this.skip.version) {
          this.skip = {};
          this.writeSkip(this.skip);
        }
        this.emit({
          phase: 'idle',
          update: null,
          progress: null,
          error: null,
          checkedAt: this.lastChecked,
          skippedUntil: null,
          skippedVersion: null,
        });
        return this.state;
      }

      // A new release resets an old skip window; it only applies per version.
      if (this.skip.version && this.skip.version !== best.version) {
        this.skip = {};
        this.writeSkip(this.skip);
      }
      this.release = best;
      const asset = this.assetForMode(best);
      if (!asset) {
        this.emit({ phase: 'idle', update: null, error: 'This release has no Windows installer attached.', checkedAt: this.lastChecked });
        return this.state;
      }

      const file = path.join(this.updatesDir(), asset.name);
      this.readyFile = this.isReadyFile(file, asset.size) ? file : null;
      this.emit({
        phase: this.readyFile ? 'ready' : 'available',
        update: this.updateInfo(best, asset),
        progress: this.readyFile
          ? { percent: 100, transferred: asset.size, total: asset.size, bytesPerSecond: 0 }
          : null,
        error: null,
        checkedAt: this.lastChecked,
        skippedVersion: this.skip.version || null,
        skippedUntil: typeof this.skip.until === 'number' ? this.skip.until : null,
      });
      console.log(`[updater] update available: ${best.version}`);
    } catch (error: any) {
      const message = error?.message || 'Could not check for updates.';
      console.warn('[updater] check failed:', message);
      const phase =
        this.state.phase === 'ready'
          ? 'ready'
          : this.state.update
            ? 'available'
            : 'idle';
      this.emit({
        phase,
        error: message,
        checkedAt: this.lastChecked,
      });
    }
    return this.state;
  }

  private pickLatest(releases: GithubRelease[]): ReleaseInfo | null {
    let best: {
      version: string;
      release: GithubRelease;
      setup: GithubAsset;
      portable: GithubAsset | null;
      sums: GithubAsset | null;
    } | null = null;
    for (const release of releases) {
      if (!release || release.draft || release.prerelease) continue;
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const setup = assets.find((asset) => Boolean(assetVersion(asset.name, 'Auralis-Setup')));
      if (!setup) continue;
      const version = assetVersion(setup.name, 'Auralis-Setup');
      if (!version) continue;
      const portable = assets.find((asset) => assetVersion(asset.name, 'Auralis-Portable') === version) || null;
      const sums = assets.find((asset) => asset.name.toLowerCase() === 'sha256sums.txt') || null;
      if (!best || isNewer(version, best.version)) {
        best = { version, release, setup, portable, sums };
      }
    }
    if (!best) return null;
    return {
      version: best.version,
      name: best.release.name || `Auralis ${best.version}`,
      notes: String(best.release.body || '').trim().slice(0, MAX_NOTES),
      publishedAt: best.release.published_at || '',
      setup: best.setup,
      portable: best.portable,
      sums: best.sums,
      hashes: {},
    };
  }

  private assetForMode(release: ReleaseInfo): GithubAsset | null {
    if (this.mode() === 'portable') return release.portable || release.setup;
    return release.setup;
  }

  private updateInfo(release: ReleaseInfo, asset: GithubAsset): UpdateInfo {
    return {
      version: release.version,
      name: release.name,
      notes: release.notes,
      publishedAt: release.publishedAt,
      size: asset.size,
      assetName: asset.name,
    };
  }

  private releasesUrl(): string {
    if (!app.isPackaged && process.env.AURALIS_UPDATE_API) return process.env.AURALIS_UPDATE_API;
    return RELEASES_API;
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await net.fetch(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Auralis/${app.getVersion()}`,
        },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchText(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await net.fetch(url, {
        headers: { 'User-Agent': `Auralis/${app.getVersion()}` },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Download returned HTTP ${response.status}.`);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }

  private async expectedHash(asset: GithubAsset): Promise<string | null> {
    if (asset.digest?.startsWith('sha256:')) return asset.digest.slice('sha256:'.length);
    if (this.release && !Object.keys(this.release.hashes).length) {
      this.release.hashes = await this.loadHashes();
    }
    return this.release?.hashes[asset.name] || null;
  }

  private async loadHashes(): Promise<Record<string, string>> {
    const hashes: Record<string, string> = {};
    const asset = this.release?.sums;
    if (!asset) return hashes;
    try {
      const text = await this.fetchText(asset.browser_download_url);
      for (const line of text.split(/\r?\n/)) {
        const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
        if (match) hashes[match[2].trim()] = match[1].toLowerCase();
      }
    } catch (error) {
      console.warn('[updater] could not read SHA256SUMS.txt', error);
    }
    return hashes;
  }

  private async fetchToFile(url: string, target: string, expectedSize: number): Promise<string> {
    const directory = path.dirname(target);
    fs.mkdirSync(directory, { recursive: true });
    const part = `${target}.part`;
    this.removeFile(part);

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let received = 0;
      let total = expectedSize;
      let lastTick = Date.now();
      let lastBytes = 0;
      const hash = crypto.createHash('sha256');
      const output = fs.createWriteStream(part, { flags: 'w' });

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        try {
          this.downloadRequest?.abort();
        } catch {
          // The request may already be finished.
        }
        this.downloadRequest = null;
        try {
          output.destroy();
        } catch {
          // The stream may already be closed.
        }
        this.removeFile(part);
        reject(error);
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        this.downloadRequest = null;
        try {
          fs.renameSync(part, target);
          resolve(hash.digest('hex'));
        } catch (error: any) {
          this.removeFile(part);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };

      const request = net.request({ url, redirect: 'follow' });
      this.downloadRequest = request;
      request.setHeader('User-Agent', `Auralis/${app.getVersion()}`);
      request.setHeader('Accept', 'application/octet-stream');

      request.on('response', (response) => {
        if (response.statusCode !== 200) {
          fail(new Error(`Update download failed with HTTP ${response.statusCode}.`));
          return;
        }
        const contentLength = Number(response.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > 0) total = contentLength;
        response.on('data', (chunk: Buffer) => {
          received += chunk.length;
          hash.update(chunk);
          output.write(chunk);
          const now = Date.now();
          if (now - lastTick >= 240) {
            const elapsed = Math.max(1, now - lastTick);
            const bytesPerSecond = Math.max(0, Math.round(((received - lastBytes) * 1000) / elapsed));
            lastTick = now;
            lastBytes = received;
            const progress: UpdateProgress = {
              percent: total > 0 ? Math.min(99.9, Math.round((received / total) * 1000) / 10) : 0,
              transferred: received,
              total,
              bytesPerSecond,
            };
            this.emit({ progress });
          }
        });
        response.on('end', () => output.end());
        response.on('error', (error: Error) => fail(error));
        output.on('error', (error: Error) => fail(error));
        output.on('close', finish);
      });
      request.on('error', (error: Error) => fail(error));
      request.on('abort', () => fail(new Error('Update download cancelled.')));
      request.end();
    });
  }

  private updatesDir(): string {
    return path.join(userDataDir(), 'updates');
  }

  private isReadyFile(file: string, size: number): boolean {
    try {
      return fs.existsSync(file) && fs.statSync(file).size === size;
    } catch {
      return false;
    }
  }

  private cleanupUpdates(): void {
    try {
      fs.rmSync(this.updatesDir(), { recursive: true, force: true });
    } catch (error) {
      console.warn('[updater] cleanup failed', error);
    }
  }

  private removeFile(file: string): void {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // Best effort.
    }
  }

  private mode(): UpdaterState['mode'] {
    if (!app.isPackaged) return 'development';
    if (process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR) return 'portable';
    return 'installed';
  }

  private updatesEnabled(): boolean {
    if (process.platform !== 'win32') return false;
    return app.isPackaged || Boolean(process.env.AURALIS_UPDATE_API);
  }

  private portableExecutable(): string | null {
    const direct = process.env.PORTABLE_EXECUTABLE_FILE;
    if (direct && fs.existsSync(direct)) return direct;
    const directory = process.env.PORTABLE_EXECUTABLE_DIR;
    if (!directory) return null;
    try {
      const candidates = fs
        .readdirSync(directory)
        .filter((name) => /^Auralis(?:-Portable-[^\\/]+)?\.exe$/i.test(name))
        .map((name) => path.join(directory, name));
      return candidates.find((file) => file.includes(app.getVersion())) || candidates[0] || null;
    } catch {
      return null;
    }
  }

  private launchPortableSwap(source: string, target: string): void {
    const script = path.join(this.updatesDir(), 'apply-portable-update.ps1');
    const content = `$ErrorActionPreference = 'SilentlyContinue'
$source = ${powershellLiteral(source)}
$target = ${powershellLiteral(target)}
$sourceSize = (Get-Item -LiteralPath $source).Length
for ($i = 0; $i -lt 120; $i++) {
  if (-not (Get-Process -Name 'Auralis' -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Seconds 1
}
for ($i = 0; $i -lt 12; $i++) {
  try {
    Copy-Item -LiteralPath $source -Destination $target -Force -ErrorAction Stop
    if ((Get-Item -LiteralPath $target).Length -eq $sourceSize) {
      break
    }
  } catch {
    Start-Sleep -Seconds 1
  }
}
# Even if replacing the portable file failed, reopen the app the user had.
Start-Process -FilePath $target
Remove-Item -LiteralPath $PSCommandPath -Force
`;
    try {
      fs.mkdirSync(path.dirname(script), { recursive: true });
      fs.writeFileSync(script, `\uFEFF${content}`, 'utf8');
      spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script],
        { detached: true, stdio: 'ignore', windowsHide: true },
      ).unref();
    } catch (error) {
      console.error('[updater] could not start portable update helper', error);
      throw error;
    }
  }

  private emit(patch: Partial<UpdaterState>): void {
    this.state = {
      ...this.state,
      ...patch,
      currentVersion: app.getVersion(),
      mode: this.mode(),
    };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // A broken renderer must never stop the updater.
      }
    }
  }

  private skipFile(): string {
    return path.join(userDataDir(), 'update-skip.json');
  }

  private readSkip(): SkipRecord {
    try {
      const raw = JSON.parse(fs.readFileSync(this.skipFile(), 'utf8'));
      if (typeof raw?.version === 'string' && typeof raw?.until === 'number') return raw;
    } catch {
      // Missing or malformed skip file.
    }
    return {};
  }

  private writeSkip(record: SkipRecord): void {
    try {
      fs.mkdirSync(userDataDir(), { recursive: true });
      fs.writeFileSync(this.skipFile(), JSON.stringify(record, null, 2), 'utf8');
    } catch (error) {
      console.warn('[updater] could not persist skip window', error);
    }
  }
}

export const updater = new AppUpdater();
