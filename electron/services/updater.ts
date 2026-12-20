import { app } from 'electron';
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
}

export interface UpdateProgress {
  received: number;
  total: number;
  done: boolean;
}

const REPO = 'Rahuldhundhara/auralis';
const UA = 'Auralis-Updater';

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

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const response = await fetch(
    `https://api.github.com/repos/${REPO}/releases?per_page=30`,
    { headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) },
  );
  if (!response.ok) return null;
  const releases = (await response.json()) as Array<Record<string, unknown>>;
  const candidate: UpdateCandidate | null = findUpdate(
    releases as never,
    app.getVersion(),
    process.platform,
    preferredLinuxAsset(),
  );
  if (!candidate) return null;
  return {
    version: candidate.version,
    tag: candidate.tag,
    name: candidate.name,
    notes: candidate.notes,
    assetName: candidate.asset.name,
    assetUrl: candidate.asset.url,
    assetSize: candidate.asset.size,
  };
}

export function updatesDir(): string {
  const dir = path.join(app.getPath('userData'), 'updates');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function downloadUpdate(
  info: UpdateInfo,
  onProgress: (progress: UpdateProgress) => void,
): Promise<string> {
  const dest = path.join(updatesDir(), info.assetName);
  if (downloadedPath === dest && fs.existsSync(dest) && downloadedInfo?.assetUrl === info.assetUrl) {
    return dest;
  }
  const response = await fetch(info.assetUrl, {
    headers: { 'User-Agent': UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status}).`);
  }
  const total = Number(response.headers.get('content-length') || info.assetSize || 0);
  let received = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      onProgress({ received, total, done: false });
      callback(null, chunk);
    },
  });
  const tmp = `${dest}.part`;
  await pipeline(response.body as never, counter, fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
  if (dest.toLowerCase().endsWith('.appimage')) {
    try {
      fs.chmodSync(dest, 0o755);
    } catch {}
  }
  downloadedPath = dest;
  downloadedInfo = info;
  onProgress({ received, total: total || received, done: true });
  return dest;
}

function relaunchAndQuit(): void {
  app.relaunch();
  app.quit();
}

export async function installUpdate(): Promise<string> {
  if (!downloadedPath || !fs.existsSync(downloadedPath)) {
    throw new Error('Download the update first.');
  }
  const file = downloadedPath;
  const lower = file.toLowerCase();

  if (process.platform === 'linux' && lower.endsWith('.appimage') && process.env.APPIMAGE) {
    // Running from an AppImage: replace that file in place, then restart.
    fs.copyFileSync(file, process.env.APPIMAGE);
    try {
      fs.chmodSync(process.env.APPIMAGE, 0o755);
    } catch {}
    relaunchAndQuit();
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
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('Installation was cancelled or failed.'))));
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

  throw new Error('Automatic install is not available for this build. The update file is in your updates folder.');
}

export function downloadedUpdateFile(): string {
  return downloadedPath;
}
