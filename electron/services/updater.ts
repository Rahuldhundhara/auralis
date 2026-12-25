import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { findUpdate, type LinuxAssetKind, type UpdateCandidate } from './updateCore';

export interface UpdateInfo {
  version: string;
  tag: string;
  name: string;
  notes: string;
  assetName: string;
  assetUrl: string;
  assetSize: number;
  digest?: string;
}

export interface UpdateProgress {
  received: number;
  total: number;
  done: boolean;
}

const REPO = 'Rahuldhundhara/auralis';
const UA = 'Auralis-Updater';
const SAFE_ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const ALLOWED_ASSET_EXTENSIONS = /\.(appimage|deb|exe|dmg|zip)$/i;

let checkedInfo: UpdateInfo | null = null;
let downloadedPath = '';
let downloadedInfo: UpdateInfo | null = null;

function preferredLinuxAsset(): LinuxAssetKind | undefined {
  if (process.platform !== 'linux') return undefined;
  if (process.env.APPIMAGE) return 'appimage';
  const execPath = String(process.execPath || '')
    .replace(/\\/g, '/')
    .toLowerCase();
  const resourcesPath = String(process.resourcesPath || '')
    .replace(/\\/g, '/')
    .toLowerCase();
  if (execPath.startsWith('/opt/auralis/') || resourcesPath.includes('/opt/auralis/')) {
    return 'deb';
  }
  return 'appimage';
}

function isValidDigest(value: string | undefined): boolean {
  return !value || /^sha256:[a-f0-9]{64}$/i.test(value);
}

function validateAssetUrl(raw: string, assetName: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('The update download URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('The update download URL is not trusted.');
  }
  if (url.hostname.toLowerCase() !== 'github.com') {
    throw new Error('The update download URL is not hosted on GitHub.');
  }
  const prefix = `/${REPO}/releases/download/`.toLowerCase();
  if (!url.pathname.toLowerCase().startsWith(prefix)) {
    throw new Error('The update download URL does not belong to Auralis releases.');
  }
  let leaf = '';
  try {
    leaf = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
  } catch {
    leaf = '';
  }
  if (leaf !== assetName) {
    throw new Error('The update asset name does not match its download URL.');
  }
}

/**
 * The renderer is not trusted to select an arbitrary file or URL. Downloads
 * are only accepted for metadata returned by the latest GitHub release check.
 */
function assertTrustedInfo(info: UpdateInfo | null | undefined): asserts info is UpdateInfo {
  if (!info || !checkedInfo) throw new Error('Check for updates again before downloading.');
  const same =
    info.version === checkedInfo.version &&
    info.tag === checkedInfo.tag &&
    info.assetName === checkedInfo.assetName &&
    info.assetUrl === checkedInfo.assetUrl &&
    info.assetSize === checkedInfo.assetSize &&
    (info.digest || '') === (checkedInfo.digest || '');
  if (!same) throw new Error('Update details changed. Check for updates again.');
  if (/[\\/]/.test(info.assetName) || !SAFE_ASSET_NAME.test(info.assetName)) {
    throw new Error('The update asset name is unsafe.');
  }
  if (!ALLOWED_ASSET_EXTENSIONS.test(info.assetName)) {
    throw new Error('Unsupported update file type.');
  }
  if (!Number.isFinite(info.assetSize) || info.assetSize < 0) {
    throw new Error('The update asset size is invalid.');
  }
  if (!isValidDigest(info.digest)) {
    throw new Error('The update asset digest is malformed.');
  }
  validateAssetUrl(info.assetUrl, info.assetName);
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const response = await fetch(
    `https://api.github.com/repos/${REPO}/releases?per_page=30`,
    {
      headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Update check failed (HTTP ${response.status}).`);
  }
  const releases = (await response.json()) as Array<Record<string, unknown>>;
  const candidate: UpdateCandidate | null = findUpdate(
    releases as never,
    app.getVersion(),
    process.platform,
    preferredLinuxAsset(),
  );
  if (!candidate) {
    checkedInfo = null;
    return null;
  }
  const info: UpdateInfo = {
    version: candidate.version,
    tag: candidate.tag,
    name: candidate.name,
    notes: candidate.notes,
    assetName: candidate.asset.name,
    assetUrl: candidate.asset.url,
    assetSize: candidate.asset.size,
    ...(candidate.asset.digest ? { digest: candidate.asset.digest } : {}),
  };
  checkedInfo = info;
  return { ...info };
}

export function updatesDir(): string {
  const dir = path.join(app.getPath('userData'), 'updates');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function updateFilePath(info: UpdateInfo): string {
  const dir = updatesDir();
  const dest = path.resolve(dir, info.assetName);
  if (!dest.startsWith(`${path.resolve(dir)}${path.sep}`)) {
    throw new Error('The update path is invalid.');
  }
  return dest;
}

async function hashFile(file: string): Promise<{ digest: string; size: number }> {
  const hash = crypto.createHash('sha256');
  let size = 0;
  await pipeline(
    fs.createReadStream(file),
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      },
    }),
    new Transform({
      transform(_chunk, _encoding, callback) {
        callback();
      },
    }),
  );
  return { digest: `sha256:${hash.digest('hex')}`, size };
}

async function verifyFile(file: string, info: UpdateInfo): Promise<void> {
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || (info.assetSize > 0 && stat.size !== info.assetSize)) {
    throw new Error('The downloaded update size does not match the release.');
  }
  if (info.digest) {
    const { digest } = await hashFile(file);
    if (digest.toLowerCase() !== info.digest.toLowerCase()) {
      throw new Error('The downloaded update failed its integrity check.');
    }
  }
}

function allowedFinalDownloadUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return host === 'github.com' || host.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

export async function downloadUpdate(
  info: UpdateInfo,
  onProgress: (progress: UpdateProgress) => void,
): Promise<string> {
  let trusted: UpdateInfo;
  try {
    assertTrustedInfo(info);
    trusted = checkedInfo!;
  } catch (error) {
    throw error;
  }
  const dest = updateFilePath(trusted);
  if (downloadedPath === dest && downloadedInfo?.assetUrl === trusted.assetUrl && fs.existsSync(dest)) {
    try {
      await verifyFile(dest, trusted);
      return dest;
    } catch {
      downloadedPath = '';
      downloadedInfo = null;
      await fs.promises.rm(dest, { force: true }).catch(() => {});
    }
  }

  const response = await fetch(trusted.assetUrl, {
    headers: { 'User-Agent': UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status}).`);
  }
  if (!allowedFinalDownloadUrl(response.url || trusted.assetUrl)) {
    await response.body.cancel().catch(() => {});
    throw new Error('The update download redirected to an untrusted host.');
  }

  const headerLength = Number(response.headers.get('content-length') || 0);
  if (trusted.assetSize > 0 && headerLength > 0 && headerLength !== trusted.assetSize) {
    await response.body.cancel().catch(() => {});
    throw new Error('The update server reported an unexpected file size.');
  }
  const expected = trusted.assetSize || (headerLength > 0 ? headerLength : 0);
  const total = expected;
  let received = 0;
  let lastEmit = 0;
  const hash = crypto.createHash('sha256');
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      const now = Date.now();
      if (now - lastEmit >= 100) {
        lastEmit = now;
        onProgress({ received, total, done: false });
      }
      callback(null, chunk);
    },
  });

  const tmp = `${dest}.part`;
  let renamed = false;
  try {
    await pipeline(response.body as never, counter, fs.createWriteStream(tmp));
    if (expected > 0 && received !== expected) {
      throw new Error('The update download was incomplete.');
    }
    if (headerLength > 0 && received !== headerLength) {
      throw new Error('The update download was incomplete.');
    }
    if (trusted.digest) {
      const actual = `sha256:${hash.digest('hex')}`;
      if (actual.toLowerCase() !== trusted.digest.toLowerCase()) {
        throw new Error('The downloaded update failed its integrity check.');
      }
    }
    fs.renameSync(tmp, dest);
    renamed = true;
    if (dest.toLowerCase().endsWith('.appimage')) {
      try {
        fs.chmodSync(dest, 0o755);
      } catch {
        // Preserve existing executable permissions on filesystems without chmod.
      }
    }
  } finally {
    if (!renamed) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // The temporary file may not have been created yet.
      }
    }
  }
  downloadedPath = dest;
  downloadedInfo = trusted;
  onProgress({ received, total: total || received, done: true });
  return dest;
}

function launchAppImageRelaunch(target: string): void {
  // An AppImage is mounted at a temporary path, so the inner executable cannot
  // be relaunched after teardown. Wait for this PID to exit before starting the
  // replaced outer AppImage so it does not race the single-instance lock.
  console.info('[auralis] restarting AppImage');
  const setsid =
    ['/usr/bin/setsid', '/bin/setsid'].find((candidate) => fs.existsSync(candidate)) || 'setsid';
  const helper = spawn(
    setsid,
    [
      '/bin/sh',
      '-c',
      'while kill -0 "$1" 2>/dev/null; do sleep 0.1; done; shift; exec "$0" "$@"',
      target,
      String(process.pid),
      ...process.argv.slice(1),
    ],
    { detached: true, stdio: 'ignore' },
  );
  helper.on('error', (error) => console.error('[auralis] relaunch helper failed', error));
  helper.unref();
}

function relaunchAndQuit(): void {
  if (process.platform === 'linux' && process.env.APPIMAGE) {
    launchAppImageRelaunch(process.env.APPIMAGE);
    app.exit(0);
    return;
  }
  app.relaunch();
  app.quit();
}

export async function installUpdate(): Promise<string> {
  if (!downloadedPath || !downloadedInfo || !fs.existsSync(downloadedPath)) {
    throw new Error('Download the update first.');
  }
  const info = downloadedInfo;
  await verifyFile(downloadedPath, info);
  const file = downloadedPath;
  const lower = file.toLowerCase();

  if (process.platform === 'linux' && lower.endsWith('.appimage') && process.env.APPIMAGE) {
    const target = path.resolve(process.env.APPIMAGE);
    const temp = path.join(
      path.dirname(target),
      `.${path.basename(target)}.auralis-update-${process.pid}-${Date.now()}.tmp`,
    );
    try {
      await fs.promises.copyFile(file, temp);
      await fs.promises.chmod(temp, 0o755).catch(() => undefined);
      // Flush the replacement before the single atomic rename so a crash or
      // power loss cannot leave a half-written executable at APPIMAGE.
      try {
        const handle = await fs.promises.open(temp, 'r');
        try {
          await handle.sync();
        } finally {
          await handle.close();
        }
      } catch {
        // Some filesystems do not support fsync on files; rename is still atomic.
      }
      await fs.promises.rename(temp, target);
    } catch (error: any) {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      throw new Error(
        `Could not replace the running AppImage at ${target}: ${error?.message || String(error)}`,
      );
    }
    launchAppImageRelaunch(target);
    setTimeout(() => app.quit(), 100);
    return 'restarting';
  }

  if (process.platform === 'linux' && lower.endsWith('.deb')) {
    const pkexec = ['/usr/bin/pkexec', 'pkexec'].find((candidate) => {
      try {
        return fs.existsSync(candidate);
      } catch {
        return false;
      }
    });
    if (pkexec) {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(pkexec, ['dpkg', '-i', file], { stdio: 'inherit' });
        child.on('error', reject);
        child.on('exit', (code) =>
          code === 0 ? resolve() : reject(new Error('Installation was cancelled or failed.')),
        );
      });
      relaunchAndQuit();
      return 'restarting';
    }
    throw new Error(`Installation was cancelled or failed. Install manually: ${file}`);
  }

  if (process.platform === 'win32' && lower.endsWith('.exe')) {
    spawn(file, ['/S'], { detached: true, stdio: 'ignore' }).unref();
    app.quit();
    return 'restarting';
  }

  if (process.platform === 'darwin' && (lower.endsWith('.dmg') || lower.endsWith('.zip'))) {
    spawn('open', [file], { detached: true, stdio: 'ignore' }).unref();
    return 'opened';
  }

  throw new Error(
    'Automatic install is not available for this build. The update file is in your updates folder.',
  );
}

export function downloadedUpdateFile(): string {
  return downloadedPath;
}
