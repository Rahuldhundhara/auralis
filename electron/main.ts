import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  session,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SessionState, Settings, Track } from '../shared/types';
import { ytm } from './services/ytm';
import { innertube } from './services/innertube';
import { streams, isIssuedStreamUrl } from './services/streams';
import { lyricsService } from './services/lyrics';
import { lastfm } from './services/lastfm';
import { discord } from './services/discord';
import { recognition } from './services/shazam';
import {
  clearChromeLoginProfile,
  disposeChromeLogin,
  findChrome,
  openChromeLogin,
} from './services/chromeLogin';
import { libraryService, setLibraryChangeHandler } from './services/library';
import {
  DEFAULT_SETTINGS,
  downloadsDir,
  ensureDownloadsDir,
  flushStores,
  libraryStore,
  sanitizeCookieString,
  sessionStore,
  settingsStore,
  userDataDir,
} from './services/store';

const APP_ID = 'com.auralis.music';
const isDev = !process.env.AURALIS_FORCE_PROD && (Boolean(process.env.AURALIS_DEV) || !app.isPackaged);
const devUrl = 'http://localhost:5173';

/**
 * Firebase Auth requires a real HTTP origin. The packaged app normally loads
 * from file://, which Firebase rejects as an unauthorised domain and where
 * popup/persistent sign-in is unreliable. Serve the built bundle from
 * 127.0.0.1 instead; fall back to file:// if the server cannot start.
 */
const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const AUTH_PORT = 41799;
let authOrigin: string | null = null;

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

/** One pending Google sign-in; the nonce stops a random local page from posting a token. */
let pendingGoogleAuth: { nonce: string; config: FirebaseWebConfig } | null = null;

/**
 * Page opened in the user's real browser. Firebase's redirect runs THERE, so
 * an account already signed into Chrome is reused. The page then hands the
 * Google ID token back to the local server, which forwards it to the renderer.
 */
function googleAuthCallbackPage(config: FirebaseWebConfig): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline' https://www.gstatic.com https://apis.google.com https://*.google.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.googleapis.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com; frame-src https://accounts.google.com https://apis.google.com https://www.gstatic.com https://*.firebaseapp.com;">
<title>Signing in to Auralis</title></head>
<body style="font:15px system-ui;background:#090b0e;color:#f2f5f7;padding:32px">
<p id="status">Use the button below to continue with the Google account already signed in here.</p>
<button id="continue" style="padding:10px 16px;border-radius:10px;border:1px solid #10b981;background:#10b981;color:#04140d;font-weight:700;cursor:pointer">Continue with Google</button>
<script type="module">
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
const config = ${JSON.stringify(config)};
const nonce = new URLSearchParams(location.search).get('nonce') || '';
const app = initializeApp(config);
const auth = getAuth(app);
const status = document.getElementById('status');
const button = document.getElementById('continue');
button.addEventListener('click', async () => {
  button.disabled = true;
  status.textContent = 'Opening Google…';
  try {
    // A real browser popup uses the account already signed into Chrome and
    // keeps the opener handle, so the redirect-result loop is avoided.
    const result = await signInWithPopup(auth, new GoogleAuthProvider());
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential || !credential.idToken) throw new Error('No Google credential returned.');
    const res = await fetch('/__/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce, token: credential.idToken }),
    });
    status.textContent = res.ok ? 'Signed in. You can close this tab and return to Auralis.' : 'Could not hand the sign-in back to Auralis.';
  } catch (error) {
    button.disabled = false;
    status.textContent = 'Google sign-in failed: ' + (error && error.message ? error.message : String(error));
  }
});
</script></body></html>`;
}

async function startLocalRendererServer(): Promise<void> {
  if (authOrigin) return;
  const root = path.join(__dirname, '..', 'dist');
  const hasBundle = fs.existsSync(path.join(root, 'index.html'));

  const server = http.createServer((request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);

      if (pathname === '/__/auth/start' && request.method === 'GET') {
        const state = pendingGoogleAuth;
        const nonce = url.searchParams.get('nonce') || '';
        if (!state || !nonce || state.nonce !== nonce) {
          response.writeHead(400).end('Invalid sign-in request');
          return;
        }
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(googleAuthCallbackPage(state.config));
        return;
      }

      if (pathname === '/__/auth/token' && request.method === 'POST') {
        const chunks: Buffer[] = [];
        request.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        request.on('end', () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { nonce?: string; token?: string };
            if (!pendingGoogleAuth || !body.nonce || body.nonce !== pendingGoogleAuth.nonce || !body.token) {
              response.writeHead(403).end('Forbidden');
              return;
            }
            const token = body.token;
            pendingGoogleAuth = null;
            broadcast('auth:google-token', token);
            response.writeHead(200).end('ok');
          } catch {
            response.writeHead(400).end('Bad request');
          }
        });
        return;
      }

      if (!hasBundle) {
        response.writeHead(404).end('Not found');
        return;
      }
      const relative = pathname === '/' ? 'index.html' : pathname.replace(/^[/\\]+/, '');
      const full = path.resolve(root, relative);
      if (!full.startsWith(root)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      fs.readFile(full, (error, body) => {
        if (error) {
          response.writeHead(404).end('Not found');
          return;
        }
        response.writeHead(200, {
          'Content-Type': STATIC_MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        response.end(body);
      });
    } catch {
      response.writeHead(400).end('Bad request');
    }
  });

  await new Promise<void>((resolve) => {
    server.once('error', () => resolve());
    // Fixed port keeps both the app origin and the browser callback stable.
    server.listen(AUTH_PORT, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') authOrigin = `http://127.0.0.1:${address.port}`;
      server.unref();
      resolve();
    });
  });
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let loginWindow: BrowserWindow | null = null;

app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Chromium otherwise grows its HTTP/media cache without a practical ceiling.
// Keep it useful for repeat artwork and streams but bounded on disk and in the
// cache index; 307 MB was measured in a real profile before this limit.
app.commandLine.appendSwitch('disk-cache-size', String(128 * 1024 * 1024));
app.commandLine.appendSwitch('media-cache-size', String(64 * 1024 * 1024));

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'auralis-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

function broadcast(channel: string, payload?: unknown) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload);
  }
}

function getWindowState(window: BrowserWindow): 'maximized' | 'unmaximized' | 'focused' | 'blurred' {
  if (window.isMaximized()) return 'maximized';
  return 'unmaximized';
}

function sendWindowState(window: BrowserWindow) {
  window.webContents.send('window:state', getWindowState(window));
}

function applyTheme(theme: Settings['theme']) {
  nativeTheme.themeSource = theme === 'system' ? 'system' : theme === 'light' ? 'light' : 'dark';
}

function resourcePath(file: string): string {
  const candidates = [
    path.join(process.resourcesPath, file),
    path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'resources', file),
    path.join(app.getAppPath(), 'resources', file),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

function iconPath(): string {
  return resourcePath('icon.png');
}

function trayPath(): string {
  return resourcePath('tray.png');
}

function createTray() {
  if (tray || !settingsStore.get().trayEnabled) return;
  const icon = trayPath() || iconPath();
  const image = icon ? nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }) : nativeImage.createEmpty();
  tray = new Tray(image);
  tray.setToolTip('Auralis');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Auralis', click: () => showWindow() },
      { type: 'separator' },
      { label: 'Home', click: () => { showWindow(); broadcast('navigate', '/home'); } },
      { label: 'Library', click: () => { showWindow(); broadcast('navigate', '/library'); } },
      { label: 'Search', click: () => { showWindow(); broadcast('navigate', '/search'); } },
      { type: 'separator' },
      { label: 'Play / Pause', click: () => broadcast('media-key', 'play-pause') },
      { label: 'Next track', click: () => broadcast('media-key', 'next') },
      { label: 'Previous track', click: () => broadcast('media-key', 'previous') },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]),
  );
  tray.on('double-click', () => showWindow());
}

function destroyTray() {
  tray?.destroy();
  tray = null;
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const bindings: Array<[string, string]> = [
    ['MediaPlayPause', 'play-pause'],
    ['MediaNextTrack', 'next'],
    ['MediaPreviousTrack', 'previous'],
    ['MediaStop', 'stop'],
  ];
  for (const [accelerator, key] of bindings) {
    try {
      globalShortcut.register(accelerator, () => broadcast('media-key', key));
    } catch {
      // Another app may own the media key; the in-app shortcuts still work.
    }
  }
}

function showWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  const settings = settingsStore.get();
  applyTheme(settings.theme);
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: settings.theme === 'light' ? '#f5f4f8' : '#090b0e',
    title: 'Auralis',
    icon: iconPath() || undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      // Keep audio running when the window is hidden, but let Chromium throttle
      // timers, animation frames and layout in the tray instead of rendering a
      // full-rate UI nobody can see.
      backgroundThrottling: true,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  mainWindow.on('maximize', () => mainWindow && sendWindowState(mainWindow));
  mainWindow.on('unmaximize', () => mainWindow && sendWindowState(mainWindow));
  mainWindow.on('focus', () => mainWindow?.webContents.send('window:state', 'focused'));
  mainWindow.on('blur', () => mainWindow?.webContents.send('window:state', 'blurred'));
  mainWindow.on('close', (event) => {
    if (!quitting && settingsStore.get().closeToTray && settingsStore.get().trayEnabled) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Firebase's Google sign-in needs a real popup that can postMessage back
    // to the renderer. Everything else still goes to the system browser.
    if (/^https:\/\//i.test(url) && /(firebaseapp\.com|google\.com|firebaseio\.com)/i.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 700,
          autoHideMenuBar: true,
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: false },
        },
      };
    }
    void openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL() || '';
    const allowed = [devUrl, authOrigin].filter(Boolean) as string[];
    if (url !== current && !allowed.some((base) => url.startsWith(base)) && !url.startsWith('file://')) {
      event.preventDefault();
      void openExternal(url);
    }
  });

  if (isDev) {
    void mainWindow.loadURL(devUrl);
    // DevTools costs a separate renderer and a lot of memory. Open it only
    // when explicitly requested instead of on every `npm run dev`.
    if (process.env.AURALIS_DEVTOOLS === '1') {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  } else if (authOrigin) {
    void mainWindow.loadURL(authOrigin);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

async function openExternal(raw: string) {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) return;
    await shell.openExternal(url.toString());
  } catch {
    // ignore malformed urls
  }
}

function readWindowSessionCookies(): string {
  return '';
}

const MEDIA_EXTENSIONS = new Set([
  '.aac',
  '.flac',
  '.m4a',
  '.m4v',
  '.mkv',
  '.mp3',
  '.mp4',
  '.oga',
  '.ogg',
  '.opus',
  '.wav',
  '.webm',
]);

function pathInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function safeRealPath(target: string): string | null {
  if (!target || !path.isAbsolute(target)) return null;
  try {
    const real = fs.realpathSync.native(target);
    return fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Local media is limited to completed downloads (current or previously recorded). */
function isAllowedLocalMedia(filePath: string): boolean {
  const real = safeRealPath(filePath);
  if (!real || !MEDIA_EXTENSIONS.has(path.extname(real).toLowerCase())) return false;
  const recorded = libraryStore.get().downloads.some((item) => {
    if (!item.path) return false;
    const recordedPath = safeRealPath(item.path);
    return recordedPath?.toLowerCase() === real.toLowerCase();
  });
  if (recorded) return true;
  const roots = [settingsStore.get().downloadDir, downloadsDir()].filter(Boolean);
  return roots.some((root) => {
    try {
      const realRoot = fs.realpathSync.native(root);
      return pathInside(real.toLowerCase(), realRoot.toLowerCase());
    } catch {
      return false;
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Artwork image pipeline (auralis-media://image/<base64url>)                  */
/* -------------------------------------------------------------------------- */

const IMAGE_CACHE_DIR = path.join(userDataDir(), 'image-cache');
const IMAGE_CACHE_MAX_FILES = 400;
const IMAGE_CACHE_VERSION = '2';
const IMAGE_MEMORY_MAX_BYTES = 16 * 1024 * 1024;
const DISK_CACHE_VERSION = '2';
const IMAGE_HOST_ALLOWLIST = /(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com)$/i;
const imageMemoryCache = new Map<string, { body: Buffer; type: string }>();
let imageMemoryBytes = 0;
let imageCacheWrites = 0;

/** Inserts into the in-memory image cache and evicts oldest entries over budget. */
function rememberImage(key: string, entry: { body: Buffer; type: string }) {
  const existing = imageMemoryCache.get(key);
  if (existing) {
    imageMemoryBytes -= existing.body.length;
    imageMemoryCache.delete(key);
  }
  imageMemoryCache.set(key, entry);
  imageMemoryBytes += entry.body.length;
  while (
    (imageMemoryBytes > IMAGE_MEMORY_MAX_BYTES || imageMemoryCache.size > 200) &&
    imageMemoryCache.size > 1
  ) {
    const oldestKey = imageMemoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = imageMemoryCache.get(oldestKey);
    if (oldest) imageMemoryBytes -= oldest.body.length;
    imageMemoryCache.delete(oldestKey);
  }
}

function imageExtension(type: string): string {
  if (type.includes('webp')) return 'webp';
  if (type.includes('png')) return 'png';
  if (type.includes('gif')) return 'gif';
  return 'jpg';
}

function imageResponse(body: Buffer, type: string): Response {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(body.length),
      'Cache-Control': 'max-age=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

/** Reads a cached image from disk, warming the memory cache on a hit. */
function readDiskImage(key: string): { body: Buffer; type: string } | undefined {
  try {
    const entries = fs.readdirSync(IMAGE_CACHE_DIR).filter((file) => file.startsWith(`${key}.`));
    for (const entry of entries) {
      const body = fs.readFileSync(path.join(IMAGE_CACHE_DIR, entry));
      const type = entry.endsWith('.webp') ? 'image/webp' : entry.endsWith('.png') ? 'image/png' : entry.endsWith('.gif') ? 'image/gif' : 'image/jpeg';
      rememberImage(key, { body, type });
      return { body, type };
    }
  } catch {
    // Cache misses are normal; ignore read errors.
  }
  return undefined;
}

/**
 * Drops artwork cached before the thumbnail-size change. The cache is only a
 * convenience, so a one-time clear is safe and removes hundreds of oversized
 * 1200 px files left behind by older versions.
 */
function ensureImageCacheVersion() {
  try {
    fs.mkdirSync(IMAGE_CACHE_DIR, { recursive: true });
    const marker = path.join(IMAGE_CACHE_DIR, '.version');
    const current = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
    if (current === IMAGE_CACHE_VERSION) return;
    for (const file of fs.readdirSync(IMAGE_CACHE_DIR)) {
      if (file === '.version') continue;
      fs.rmSync(path.join(IMAGE_CACHE_DIR, file), { force: true, recursive: true });
    }
    fs.writeFileSync(marker, IMAGE_CACHE_VERSION);
  } catch {
    // Cache cleanup is best effort.
  }
}

/**
 * One-time cleanup for profiles that grew before the disk-cache limit existed.
 * Runs after the window is usable so it never delays startup.
 */
async function trimBrowserCacheOnce() {
  const marker = path.join(userDataDir(), '.cache-version');
  try {
    const current = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
    if (current === DISK_CACHE_VERSION) return;
    await session.defaultSession.clearCache();
    fs.writeFileSync(marker, DISK_CACHE_VERSION);
  } catch {
    // Clearing the HTTP cache is best effort.
  }
}

/** Keeps the disk cache bounded; oldest files go first. */
function pruneImageCache() {
  try {
    fs.mkdirSync(IMAGE_CACHE_DIR, { recursive: true });
    const files = fs
      .readdirSync(IMAGE_CACHE_DIR)
      .filter((file) => file !== '.version')
      .map((file) => {
        const full = path.join(IMAGE_CACHE_DIR, file);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => a.mtime - b.mtime);
    if (files.length <= IMAGE_CACHE_MAX_FILES) return;
    for (const file of files.slice(0, files.length - IMAGE_CACHE_MAX_FILES)) {
      fs.rmSync(file.full, { force: true });
    }
  } catch {
    // A full or unwritable cache must never break artwork rendering.
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchProxiedImage(remote: string): Promise<Response> {
  const parsed = new URL(remote);
  if (!/^https:$/i.test(parsed.protocol) || !IMAGE_HOST_ALLOWLIST.test(parsed.hostname)) {
    return new Response('Forbidden', { status: 403, headers: { 'Access-Control-Allow-Origin': '*' } });
  }
  const key = Buffer.from(remote).toString('base64url');
  const memory = imageMemoryCache.get(key);
  if (memory) return imageResponse(memory.body, memory.type);

  const disk = readDiskImage(key);
  if (disk) return imageResponse(disk.body, disk.type);

  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    Referer: 'https://music.youtube.com/',
  };

  // Two attempts with a short backoff: ytimg occasionally drops the first
  // request, and a spinner that recovers itself beats a broken cover.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await net.fetch(remote, { headers });
      const type = (response.headers.get('content-type') || 'image/jpeg').split(';')[0];
      if (!response.ok || !type.startsWith('image/')) {
        if (attempt === 0) {
          await sleep(350);
          continue;
        }
        return new Response('Image unavailable', { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      const body = Buffer.from(await response.arrayBuffer());
      rememberImage(key, { body, type });
      imageCacheWrites += 1;
      try {
        fs.mkdirSync(IMAGE_CACHE_DIR, { recursive: true });
        fs.writeFileSync(path.join(IMAGE_CACHE_DIR, `${key}.${imageExtension(type)}`), body);
        if (imageCacheWrites % 64 === 0) pruneImageCache();
      } catch {
        // Disk caching is best effort.
      }
      return imageResponse(body, type);
    } catch {
      if (attempt === 0) await sleep(350);
    }
  }
  // CORS-wrapped 502 so the renderer's onError fires and the fallback renders.
  return new Response('Image fetch failed', { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } });
}

function registerMediaProtocol() {
  ensureImageCacheVersion();
  protocol.handle('auralis-media', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host === 'image') {
        const encoded = url.pathname.replace(/^\//, '');
        try {
          const remote = Buffer.from(encoded, 'base64url').toString('utf8');
          if (!remote) return new Response('Bad request', { status: 400 });
          return await fetchProxiedImage(remote);
        } catch {
          return new Response('Bad request', { status: 400 });
        }
      }
      if (url.host === 'local') {
        const filePath = decodeURIComponent(url.pathname.replace(/^\//, ''));
        if (!isAllowedLocalMedia(filePath)) {
          return new Response('Not found', { status: 404 });
        }
        const response = await net.fetch(pathToFileURL(filePath).toString());
        return withCors(response);
      }
      if (url.host === 'stream') {
        const encoded = url.pathname.replace(/^\//, '');
        const remote = Buffer.from(encoded, 'base64url').toString('utf8');
        if (!/^https:\/\//i.test(remote) || !isIssuedStreamUrl(remote)) {
          return new Response('Forbidden', { status: 403 });
        }
        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
          Referer: 'https://music.youtube.com/',
          Origin: 'https://music.youtube.com',
        };
        const range = request.headers.get('range');
        if (range) headers.Range = range;
        let response: Response;
        const started = Date.now();
        try {
          response = await net.fetch(remote, { headers, method: 'GET' });
        } catch (error: any) {
          // Chromium's network stack occasionally fails a range request right
          // after the media element cancels the previous one. Node's stack is
          // a separate connection to the same host, so retrying there keeps
          // playback alive instead of leaving the track on a spinner.
          if (process.env.AURALIS_DEBUG_STREAM) {
            console.log('[media] net.fetch failed', error?.message || error, range || 'no-range', `${Date.now() - started}ms`);
          }
          try {
            response = await fetch(remote, { headers, method: 'GET' });
          } catch (fallbackError: any) {
            if (process.env.AURALIS_DEBUG_STREAM) {
              console.log('[media] failed', fallbackError?.message || fallbackError, range || 'no-range');
            }
            return new Response(fallbackError?.message || 'Media request failed', { status: 502 });
          }
        }
        if (process.env.AURALIS_DEBUG_STREAM) {
          const params = new URL(remote).searchParams;
          console.log(
            '[media]',
            response.status,
            range || 'no-range',
            `itag=${params.get('itag')}`,
            `c=${params.get('c')}`,
            `n=${params.get('n') ? 'yes' : 'no'}`,
            remote.slice(0, 60),
          );
          if (response.status >= 400) {
            const body = await response.clone().text().catch(() => '');
            console.log('[media] body', body.slice(0, 300));
          }
        }
        return withCors(response);
      }
      return new Response('Not found', { status: 404 });
    } catch (error: any) {
      if (process.env.AURALIS_DEBUG_STREAM) {
        console.log('[media] failed', error?.message || error);
      }
      return new Response(error?.message || 'Media request failed', { status: 502 });
    }
  });
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Headers', 'Range');
  headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const LOGIN_PARTITION = 'persist:auralis-login';

/** Drops the sign-in window's cookie jar; the saved app session is unaffected. */
async function clearLoginPartition(): Promise<void> {
  try {
    await session.fromPartition(LOGIN_PARTITION).clearStorageData({ storages: ['cookies'] });
  } catch {
    // Best effort: signing out must still succeed if the partition is locked.
  }
}

async function openEmbeddedLoginWindow(): Promise<SessionState> {
  if (loginWindow) {
    loginWindow.focus();
    return ytm.session();
  }
  const partition = LOGIN_PARTITION;
  const loginSession = session.fromPartition(partition);
  const userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
  loginSession.setUserAgent(userAgent);
  loginWindow = new BrowserWindow({
    width: 560,
    height: 760,
    parent: mainWindow || undefined,
    modal: false,
    title: 'Sign in to YouTube Music',
    autoHideMenuBar: true,
    webPreferences: {
      partition,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  loginWindow.webContents.setUserAgent(userAgent);

  return new Promise<SessionState>((resolve) => {
    let settled = false;
    let pending: Promise<boolean> | null = null;
    let poller: NodeJS.Timeout | undefined;
    const complete = (state: SessionState) => {
      if (settled) return;
      settled = true;
      if (poller) clearInterval(poller);
      resolve(state);
    };
    // Reads the YouTube auth cookies from the login partition and, once they
    // exist, adopts them as the app session. Runs on every navigation, on a
    // short poll (Google's flow finishes with client-side routing, so a
    // navigation event alone is not reliable) and once when the window
    // closes.
    const finish = (): Promise<boolean> => {
      if (settled) return Promise.resolve(false);
      if (pending) return pending;
      pending = (async () => {
        try {
          const cookies = await loginSession.cookies.get({});
          const names = new Map<string, string>();
          for (const cookie of cookies) {
            if (!cookie.name || !cookie.value) continue;
            if (cookie.domain?.includes('youtube.com')) names.set(cookie.name, cookie.value);
          }
          if (!names.has('SAPISID') && !names.has('__Secure-3PAPISID') && !names.has('SID')) return false;
          const cookie = [...names.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
          const state = await ytm.setCookies(cookie);
          // The app session now owns these cookies. Dropping the copy in the
          // login partition keeps a later sign-out from silently signing the
          // same account back in when the window is reopened.
          await clearLoginPartition();
          broadcast('session-change', state);
          complete(state);
          loginWindow?.close();
          loginWindow = null;
          return true;
        } catch {
          return false;
        } finally {
          pending = null;
        }
      })();
      return pending;
    };

    const isYoutube = (url: string) => /^https:\/\/([a-z0-9-]+\.)*youtube\.com\//i.test(url);
    loginWindow!.webContents.on('did-navigate', (_event, url) => {
      if (isYoutube(url)) void finish();
    });
    loginWindow!.webContents.on('did-navigate-in-page', (_event, url) => {
      if (isYoutube(url)) void finish();
    });
    loginWindow!.webContents.on('did-redirect-navigation', (_event, url) => {
      if (isYoutube(url)) void finish();
    });
    poller = setInterval(() => {
      void finish();
    }, 1500);
    loginWindow!.on('closed', () => {
      void (async () => {
        // The listener has to outlive the window: a user can close it right
        // after the redirect, and the cookies are still readable.
        const done = await finish().catch(() => false);
        loginWindow = null;
        if (!done) complete(ytm.session());
      })();
    });
    loginWindow!.loadURL(
      'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F&flowName=GlifWebSignIn',
    ).catch(() => {
      loginWindow?.close();
      complete(ytm.session());
    });
  });
}

/**
 * Sign-in entry point. On a desktop with Chrome installed, a real Chrome
 * window opens with a profile owned by Auralis; the user signs in to Google
 * there and Auralis copies only the YouTube cookies into the app session.
 * The embedded window is a fallback for machines without Chrome.
 */
async function openLoginWindow(): Promise<SessionState> {
  if (!findChrome()) return openEmbeddedLoginWindow();
  try {
    const state = await openChromeLogin();
    if (state.hasCookies) {
      await clearLoginPartition();
      broadcast('session-change', state);
    }
    return state;
  } catch (error) {
    console.warn('[auralis] Chrome sign-in failed, using the embedded window', error);
    return openEmbeddedLoginWindow();
  }
}

function settingsPatchHandlers() {
  ipcMain.handle('settings:set', (_event, patch: Partial<Settings>) => {
    const previous = settingsStore.get();
    const merged = settingsStore.update((current) => mergeSettings(current, patch));
    if (merged.theme !== previous.theme) applyTheme(merged.theme);
    if (merged.trayEnabled !== previous.trayEnabled) {
      if (merged.trayEnabled) createTray();
      else destroyTray();
    }
    if (merged.language !== previous.language || merged.region !== previous.region) {
      innertube.setLocale({ hl: merged.language || 'en', gl: merged.region || 'US' });
    }
    broadcast('settings-change', merged);
    return merged;
  });
  ipcMain.handle('settings:reset', () => {
    const merged = settingsStore.set(structuredClone(DEFAULT_SETTINGS));
    applyTheme(merged.theme);
    if (merged.trayEnabled) createTray();
    else if (tray) {
      tray.destroy();
      tray = null;
    }
    broadcast('settings-change', merged);
    return merged;
  });
}

function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...current, ...patch };
  if (patch.eq) next.eq = { ...current.eq, ...patch.eq, bands: patch.eq.bands ? [...patch.eq.bands] : current.eq.bands };
  if (patch.lastfm) next.lastfm = { ...current.lastfm, ...patch.lastfm };
  if (patch.discord) next.discord = { ...current.discord, ...patch.discord };
  if (patch.translation) next.translation = { ...current.translation, ...patch.translation };
  next.volume = Math.min(1, Math.max(0, Number(next.volume) || 0));
  next.playbackRate = Math.min(2, Math.max(0.5, Number(next.playbackRate) || 1));
  return next;
}

function registerIpc() {
  ipcMain.handle('app:info', async () => {
    let resolvedDownloads = downloadsDir();
    try {
      resolvedDownloads = ensureDownloadsDir() || downloadsDir();
    } catch (error) {
      console.error('[app] download folder unavailable', error);
    }
    const [ytDlpVersion, ffmpegAvailable] = await Promise.all([
      streams.ytdlpVersion(),
      streams.ffmpegAvailable(),
    ]);
    return {
      name: 'Auralis',
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      userData: userDataDir(),
      downloadsDir: resolvedDownloads,
      ytDlpVersion,
      ffmpegAvailable,
      skipLogin: process.env.AURALIS_SKIP_LOGIN === '1',
    };
  });
  ipcMain.handle('app:minimize', () => mainWindow?.minimize());
  ipcMain.handle('app:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('app:close', () => mainWindow?.close());
  ipcMain.handle('app:open-external', (_event, url: string) => openExternal(url));
  ipcMain.handle('auth:open-google', async (_event, payload: FirebaseWebConfig & { nonce: string }) => {
    if (!authOrigin) await startLocalRendererServer();
    if (!authOrigin || !payload?.apiKey || !payload?.nonce) return false;
    pendingGoogleAuth = {
      nonce: payload.nonce,
      config: {
        apiKey: payload.apiKey,
        authDomain: payload.authDomain,
        projectId: payload.projectId,
        storageBucket: payload.storageBucket,
        messagingSenderId: payload.messagingSenderId,
        appId: payload.appId,
      },
    };
    const callback = `${authOrigin}/__/auth/start?nonce=${encodeURIComponent(payload.nonce)}`;
    await shell.openExternal(callback);
    return true;
  });
  ipcMain.handle('app:show-item', (_event, target: string) => {
    if (target && fs.existsSync(target)) shell.showItemInFolder(target);
  });
  ipcMain.handle('app:choose-folder', async (_event, defaultPath?: string) => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a folder',
      defaultPath: defaultPath || downloadsDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle('app:set-badge', (_event, text: string) => {
    const count = Number(text);
    if (Number.isFinite(count)) app.setBadgeCount(Math.max(0, Math.round(count)));
  });
  ipcMain.handle('app:flash-frame', (_event, flag: boolean) => mainWindow?.flashFrame(Boolean(flag)));
  ipcMain.handle('app:set-theme', (_event, dark: boolean) => {
    nativeTheme.themeSource = dark ? 'dark' : 'light';
    return true;
  });
  ipcMain.handle('app:relaunch', () => {
    quitting = true;
    app.relaunch();
    app.exit(0);
  });
  ipcMain.handle('shell:open-path', (_event, target: string) => {
    if (!target) return 'Missing path.';
    return shell.openPath(target);
  });

  ipcMain.handle('settings:get', () => settingsStore.get());
  settingsPatchHandlers();

  ipcMain.handle('library:get', () => libraryService.get());
  ipcMain.handle('library:replace', (_event, data: Parameters<typeof libraryService.replace>[0]) =>
    libraryService.replace(data),
  );
  ipcMain.handle('library:like', async (_event, track: Track) => {
    const data = libraryService.like(track);
    if (settingsStore.get().autoDownloadLiked) {
      streams.download(track, (progress) => broadcast('download-progress', progress)).catch(() => {});
    }
    return data;
  });
  ipcMain.handle('library:unlike', (_event, trackId: string) => libraryService.unlike(trackId));
  ipcMain.handle('library:is-liked', (_event, trackId: string) => libraryService.isLiked(trackId));
  ipcMain.handle('library:add-recent', (_event, track: Track) => libraryService.addRecent(track));
  ipcMain.handle('library:record-event', (_event, event: Parameters<typeof libraryService.recordEvent>[0]) =>
    libraryService.recordEvent(event),
  );
  ipcMain.handle('library:create-playlist', (_event, name: string, description?: string) =>
    libraryService.createPlaylist(name, description),
  );
  ipcMain.handle('library:rename-playlist', (_event, id: string, name: string, description?: string) =>
    libraryService.renamePlaylist(id, name, description),
  );
  ipcMain.handle('library:delete-playlist', (_event, id: string) => libraryService.deletePlaylist(id));
  ipcMain.handle('library:add-to-playlist', (_event, id: string, track: Track) =>
    libraryService.addToPlaylist(id, track),
  );
  ipcMain.handle('library:remove-from-playlist', (_event, id: string, trackId: string) =>
    libraryService.removeFromPlaylist(id, trackId),
  );
  ipcMain.handle('library:reorder-playlist', (_event, id: string, from: number, to: number) =>
    libraryService.reorderPlaylist(id, from, to),
  );
  ipcMain.handle('library:add-search-history', (_event, query: string) => libraryService.addSearchHistory(query));
  ipcMain.handle('library:remove-search-history', (_event, query: string) => libraryService.removeSearchHistory(query));
  ipcMain.handle('library:clear-search-history', () => libraryService.clearSearchHistory());
  ipcMain.handle('library:clear-recent', () => libraryService.clearRecent());
  ipcMain.handle('library:save-album', (_event, album) => libraryService.saveAlbum(album));
  ipcMain.handle('library:remove-album', (_event, id: string) => libraryService.removeAlbum(id));
  ipcMain.handle('library:save-artist', (_event, artist) => libraryService.saveArtist(artist));
  ipcMain.handle('library:remove-artist', (_event, id: string) => libraryService.removeArtist(id));
  ipcMain.handle('library:get-downloads', () => libraryService.getDownloads());
  ipcMain.handle('library:remove-download', (_event, id: string, deleteFile?: boolean) =>
    libraryService.removeDownload(id, deleteFile),
  );
  ipcMain.handle('library:clear-downloads', (_event, deleteFiles?: boolean) => libraryService.clearDownloads(deleteFiles));

  ipcMain.handle('yt:session', () => ytm.session());
  ipcMain.handle('yt:set-cookies', (_event, cookie: string) => ytm.setCookies(sanitizeCookieString(cookie)));
  ipcMain.handle('yt:clear-session', async () => {
    await clearLoginPartition();
    await clearChromeLoginProfile();
    return ytm.clearSession();
  });
  ipcMain.handle('yt:login', () => openLoginWindow());
  ipcMain.handle('yt:home', (_event, continuation?: string) => ytm.home(continuation));
  ipcMain.handle('yt:explore', () => ytm.explore());
  ipcMain.handle('yt:charts', () => ytm.charts());
  ipcMain.handle('yt:new-releases', () => ytm.newReleases());
  ipcMain.handle('yt:moods', () => ytm.moods());
  ipcMain.handle('yt:browse', (_event, id?: string, params?: string, continuation?: string) =>
    ytm.browsePage(id, params, continuation),
  );
  ipcMain.handle('yt:browse-endpoint', (_event, endpoint) => ytm.browseEndpoint(endpoint));
  ipcMain.handle('yt:artist', (_event, id: string) => ytm.artist(id));
  ipcMain.handle('yt:album', (_event, id: string) => ytm.album(id));
  ipcMain.handle('yt:playlist', (_event, id: string) => ytm.playlist(id));
  ipcMain.handle('yt:podcast', (_event, id: string) => ytm.podcast(id));
  ipcMain.handle('yt:detail-continuation', (_event, continuation: string) => ytm.detailContinuation(continuation));
  ipcMain.handle('yt:search', (_event, query: string, filter?: string, continuation?: string) =>
    ytm.search(query, filter, continuation),
  );
  ipcMain.handle('yt:search-suggestions', (_event, query: string) => ytm.searchSuggestions(query));
  ipcMain.handle('yt:next', (_event, endpoint, continuation?: string) => ytm.next(endpoint, continuation));
  ipcMain.handle('yt:lyrics', (_event, endpoint) => ytm.lyrics(endpoint));
  ipcMain.handle('yt:transcript', (_event, videoId: string) => ytm.transcript(videoId));
  ipcMain.handle('yt:library', () => ytm.library());
  ipcMain.handle('yt:library-page', (_event, id: string, params?: string, continuation?: string) =>
    ytm.libraryPage(id, params, continuation),
  );
  ipcMain.handle('yt:history', () => ytm.history());
  ipcMain.handle('yt:account', () => ytm.account());
  ipcMain.handle('yt:rate', (_event, videoId: string, rating: 'like' | 'dislike' | 'none') => ytm.rate(videoId, rating));
  ipcMain.handle('yt:subscribe', (_event, channelId: string, subscribe: boolean, params?: string) =>
    ytm.subscribe(channelId, subscribe, params),
  );
  ipcMain.handle('yt:add-to-yt-playlist', (_event, playlistId: string, videoId: string) =>
    ytm.addToYTPlaylist(playlistId, videoId),
  );
  ipcMain.handle('yt:remove-from-yt-playlist', (_event, playlistId: string, videoId: string, setVideoId: string) =>
    ytm.removeFromYTPlaylist(playlistId, videoId, setVideoId),
  );
  ipcMain.handle('yt:create-yt-playlist', (_event, title: string) => ytm.createYTPlaylist(title));
  ipcMain.handle('yt:rename-yt-playlist', (_event, playlistId: string, title: string) =>
    ytm.renameYTPlaylist(playlistId, title),
  );
  ipcMain.handle('yt:delete-yt-playlist', (_event, playlistId: string) => ytm.deleteYTPlaylist(playlistId));
  ipcMain.handle('yt:add-to-library', (_event, videoId: string) => ytm.addToLibrary(videoId));
  ipcMain.handle('yt:remove-from-library', (_event, videoId: string) => ytm.removeFromLibrary(videoId));

  ipcMain.handle('player:resolve', (_event, track: Track) => streams.resolve(track));
  ipcMain.handle('player:prefetch', (_event, track: Track) => streams.prefetch(track));
  ipcMain.handle('player:download', (_event, track: Track) =>
    streams.download(track, (progress) => broadcast('download-progress', progress)),
  );
  ipcMain.handle('player:cancel-download', (_event, id: string) => {
    streams.cancelDownload(id);
  });
  ipcMain.handle('player:invalidate', (_event, trackId: string) => {
    streams.invalidate(trackId);
  });
  ipcMain.handle('player:ffmpeg-available', () => streams.ffmpegAvailable());
  ipcMain.handle('player:ytdlp-update', () => streams.update());

  ipcMain.handle('lyrics:fetch', (_event, track: Track, providers?: string[], force?: boolean) =>
    lyricsService.fetch(track, providers, force),
  );
  ipcMain.handle('lyrics:translate', (_event, lines: string[], targetLanguage?: string) =>
    lyricsService.translate(lines, targetLanguage),
  );

  ipcMain.handle('lastfm:state', () => lastfm.state());
  ipcMain.handle('lastfm:begin-auth', () => lastfm.beginAuth());
  ipcMain.handle('lastfm:complete-auth', async (_event, token: string) => {
    const state = await lastfm.completeAuth(token);
    broadcast('settings-change', settingsStore.get());
    return state;
  });
  ipcMain.handle('lastfm:disconnect', () => {
    const state = lastfm.disconnect();
    broadcast('settings-change', settingsStore.get());
    return state;
  });
  ipcMain.handle('lastfm:now-playing', (_event, track: Track) => lastfm.nowPlaying(track));
  ipcMain.handle('lastfm:scrobble', (_event, track: Track, startedAt: number) => lastfm.scrobble(track, startedAt));
  ipcMain.handle('lastfm:love', (_event, track: Track, loved: boolean) => lastfm.love(track, loved));

  ipcMain.handle('discord:update', (_event, track: Track | null, playing: boolean) => discord.update(track, playing));
  ipcMain.handle('discord:clear', () => discord.clear());

  ipcMain.handle('recognize:from-file', (_event, file: string) => recognition.fromFile(file));
  ipcMain.handle('recognize:from-video-id', (_event, videoId: string) => recognition.fromVideoId(videoId));
  ipcMain.handle('recognize:from-pcm', (_event, data: ArrayBuffer | Uint8Array) => {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    return recognition.fromPcm(buffer);
  });
}

async function bootstrap() {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => showWindow());
  if (!settingsStore.get().hardwareAcceleration) app.disableHardwareAcceleration();
  await app.whenReady();

  // Firebase's Google sign-in popup must keep its opener handle across the
  // accounts.google.com redirect. Google sends Cross-Origin-Opener-Policy,
  // which severs that handle and makes Firebase's `window.closed` check fail
  // with "Cross-Origin-Opener-Policy policy would block the window.closed
  // call". Strip COOP/COEP only on the auth domains, never on app/API hosts.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders || {}) };
    let host = '';
    try {
      host = new URL(details.url).hostname;
    } catch {
      // Malformed URL: leave the headers untouched.
    }
    if (/(^|\.)(firebaseapp\.com|google\.com|gstatic\.com)$/i.test(host)) {
      for (const name of Object.keys(headers)) {
        if (/^cross-origin-(opener|embedder)-policy(-report-only)?$/i.test(name)) {
          delete headers[name];
        }
      }
    }
    callback({ responseHeaders: headers });
  });

  // safeStorage is only usable after the app is ready on Windows. The
  // Innertube client copies the session when the module is imported, so
  // refresh it here — otherwise a valid encrypted cookie looks signed out
  // on every cold start.
  innertube.refreshSession();
  if (innertube.hasCookies && !sessionStore.account) {
    void ytm
      .account()
      .then((account) => {
        if (!account) return;
        sessionStore.account = account;
        broadcast('session-change', ytm.session());
      })
      .catch(() => undefined);
  }
  applyTheme(settingsStore.get().theme);
  registerMediaProtocol();
  registerIpc();
  setLibraryChangeHandler((data) => broadcast('library-change', data));
  libraryService.reconcileDownloads();
  await startLocalRendererServer();
  createWindow();
  createTray();
  registerShortcuts();
  setTimeout(() => {
    void trimBrowserCacheOnce();
  }, 15000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });
}

app.on('before-quit', () => {
  quitting = true;
  disposeChromeLogin();
  flushStores();
  void discord.clear();
  // A second instance quits before Electron is ready. Calling globalShortcut
  // then throws and shows an error dialog instead of focusing the first window.
  if (app.isReady()) globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !settingsStore.get().trayEnabled) app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

void bootstrap().catch((error) => {
  console.error('[auralis] startup failed', error);
  dialog.showErrorBox('Auralis failed to start', String(error?.stack || error));
  app.quit();
});

// Keep a reference so the store module is initialized before bootstrap reads it.
void readWindowSessionCookies;
void sessionStore;
void DEFAULT_SETTINGS;
