import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Captures the product screenshots shown in README.md from a clean profile
// using a mocked Firebase listener (no personal account or Firestore access).
// By default it launches the packaged release build; set AURALIS_USE_SOURCE=1
// to run the current dist/ renderer through the local electron dependency.
const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const executablePath = path.resolve(
  process.env.AURALIS_PACKAGED_EXE || `release/${packageJson.version}/win-unpacked/Auralis.exe`,
);
if (!fs.existsSync(executablePath)) throw new Error(`Packaged app not found: ${executablePath}`);

const outDir = path.resolve(process.env.AURALIS_DOCS_SHOTS || 'docs/screenshots');
fs.mkdirSync(outDir, { recursive: true });
const failureShot = path.join(os.tmpdir(), 'auralis-docs-failure.png');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'auralis-docs-'));
const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auralis-docs-dl-'));

const useSourceBuild = process.env.AURALIS_USE_SOURCE === '1';
const launchOptions = useSourceBuild
  ? {
      args: ['.', `--user-data-dir=${userData}`],
      cwd: process.cwd(),
      env: { ...process.env, AURALIS_FORCE_PROD: '1', AURALIS_SKIP_LOGIN: '1' },
    }
  : {
      executablePath,
      args: [`--user-data-dir=${userData}`],
      env: { ...process.env, AURALIS_SKIP_LOGIN: '1' },
    };
const app = await electron.launch({ ...launchOptions, timeout: 90000 });

let page;
try {
  page = await app.firstWindow({ timeout: 90000 });
  page.on('pageerror', (error) => console.log('[pageerror]', error.message));
  page.setDefaultTimeout(45000);

  // The app requires a Firebase sign-in. Emulate a signed-in test listener in
  // the network layer so screenshots never touch a real account or Firestore.
  const mockUser = {
    localId: 'AuralisScreenshotUser00001',
    email: 'listener@auralis.app',
    displayName: 'Auralis Listener',
    emailVerified: true,
  };
  const corsHeaders = {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
  };
  await page.route(/^https:\/\/identitytoolkit\.googleapis\.com\//, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders });
    if (request.url().includes('accounts:signInWithPassword')) {
      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        body: JSON.stringify({
          kind: 'identitytoolkit#VerifyPasswordResponse',
          ...mockUser,
          idToken: 'auralis-screenshot-id-token',
          registered: true,
          refreshToken: 'auralis-screenshot-refresh-token',
          expiresIn: '3600',
        }),
      });
    }
    if (request.url().includes('accounts:lookup')) {
      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        body: JSON.stringify({
          users: [
            {
              ...mockUser,
              photoUrl: '',
              passwordHash: 'screenshot',
              providerUserInfo: [],
              createdAt: '1734300000000',
              lastLoginAt: '1734300000000',
            },
          ],
        }),
      });
    }
    return route.fulfill({
      status: 400,
      headers: corsHeaders,
      body: JSON.stringify({ error: { code: 400, message: 'UNSUPPORTED' } }),
    });
  });
  await page.route(/^https:\/\/securetoken\.googleapis\.com\//, (route) =>
    route.fulfill({
      status: 200,
      headers: corsHeaders,
      body: JSON.stringify({ access_token: 'auralis-screenshot-id-token', expires_in: '3600', token_type: 'Bearer' }),
    }),
  );
  await page.route(/^https:\/\/firestore\.googleapis\.com\//, (route) => route.abort());

  // Wait for the auth gate, then sign in with the mocked listener.
  await page.waitForSelector('.auth-page', { timeout: 60000 });
  await page.locator('.auth-choice-primary').click();
  await page.locator('.auth-form input[type="email"]').fill(mockUser.email);
  await page.locator('.auth-form input[type="password"]').fill('screenshots-only');
  await page.locator('.auth-form .auth-submit').click();

  // Match the 1440x864 logical capture size used by the README screenshots.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      win.unmaximize();
      win.setContentSize(1442, 864);
    }
  });
  await page.waitForTimeout(800);

  async function idle(min = 600, max = 30000) {
    await page.waitForTimeout(min);
    const started = Date.now();
    while (Date.now() - started < max) {
      if (!(await page.locator('.skeleton').count())) return;
      await page.waitForTimeout(300);
    }
  }

  async function waitForArtwork(max = 25000) {
    const started = Date.now();
    while (Date.now() - started < max) {
      const pending = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-artwork-status="loading"]')).filter((element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.width > 32 &&
            rect.height > 32 &&
            rect.bottom > 0 &&
            rect.top < window.innerHeight &&
            rect.right > 0 &&
            rect.left < window.innerWidth &&
            getComputedStyle(element).visibility !== 'hidden'
          );
        }).length,
      );
      if (!pending) break;
      await page.waitForTimeout(300);
    }
    const stuck = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-artwork-status="loading"]')).filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 32 && rect.height > 32 && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
      }).length,
    );
    if (stuck) console.log(`[artwork] ${stuck} visible image(s) still loading after ${max}ms`);
    await page.waitForTimeout(450);
  }

  async function shot(name) {
    await idle(600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.content-scroll').evaluate((element) => { element.scrollTop = 0; }).catch(() => {});
    await waitForArtwork();
    await page.waitForTimeout(300);
    const file = path.join(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const meta = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio,
    }));
    console.log(`[shot] ${name}.png`, JSON.stringify(meta));
  }

  async function sidebar(label) {
    await page.locator('.sidebar-item', { hasText: label }).first().click();
    await idle(700);
  }

  async function searchFor(query) {
    const input = page.locator('.top-search input').first();
    await input.fill(query);
    await input.press('Enter');
    await page.waitForSelector('.search-page', { timeout: 30000 });
    await idle(500);
    await page.waitForFunction(
      () => {
        if (document.querySelector('.search-page .skeleton')) return false;
        return document.querySelectorAll('.search-page .track-row, .search-page .media-card').length > 0;
      },
      { timeout: 60000 },
    );
    await idle(300);
  }

  async function chip(label) {
    await page.locator('.chips .chip', { hasText: label }).first().click();
    await page.waitForTimeout(700);
    await page.waitForFunction(
      (value) => {
        const selected = Array.from(document.querySelectorAll('.chips .chip')).find(
          (element) => element.textContent?.trim() === value,
        );
        if (!selected?.classList.contains('is-selected')) return false;
        if (document.querySelector('.search-page .skeleton')) return false;
        return document.querySelectorAll('.search-page .track-row, .search-page .media-card').length > 0;
      },
      label,
      { timeout: 60000 },
    );
    await idle(300);
  }

  async function back() {
    await page.locator('.top-nav-buttons button[aria-label="Go back"]').click();
    await idle(500);
  }

  async function openFirstCard() {
    await page.locator('.media-card .card-art-button').first().click();
    await idle(1000);
  }

  // Home
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.waitForSelector('.home-page .media-card', { timeout: 30000 });
      break;
    } catch (error) {
      const retry = page.getByRole('button', { name: 'Try again' });
      if ((await retry.count()) === 0) throw error;
      await retry.first().click();
      await page.waitForTimeout(1500);
    }
  }
  await idle(1200);
  await page.evaluate(async (dir) => {
    const current = await window.auralis.settings.get();
    await window.auralis.settings.set({
      downloadDir: dir,
      theme: 'dark',
      accent: '#10b981',
      eq: { ...current.eq, enabled: false },
    });
  }, downloadDir);
  await page.waitForTimeout(400);
  await shot('home');

  // Explore: Moods & genres
  await sidebar('Explore');
  await page.waitForSelector('.explore-page');
  await page.locator('.explore-tab', { hasText: 'Moods' }).first().click();
  await idle(1200);
  await shot('moods');

  // Play a Punjabi song and open Now Playing with the radio queue.
  await searchFor('Suniyan Suniyan');
  await chip('Songs');
  await page.locator('.search-page .track-row').first().click();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await page.waitForTimeout(500);
    const time = (await page.locator('.seek-bar .time').first().textContent().catch(() => '0:00')) || '0:00';
    if (time !== '0:00') break;
  }
  await page.locator('.player-right button[aria-label="Open now playing"]').click();
  await page.waitForSelector('.now-playing');
  await page.locator('.np-tabs button', { hasText: 'Queue' }).click();
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const rows = await page.locator('.now-playing .queue-row').count();
    if (rows > 5) break;
    await page.waitForTimeout(500);
  }
  await shot('now-playing');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  // Album detail
  await searchFor('Old Evergreen Songs');
  await chip('Albums');
  await openFirstCard();
  await page.waitForSelector('.detail-hero h1');
  await idle(900);
  await shot('album');
  await back();

  // Artist detail
  await searchFor('Arijit Singh');
  await chip('Artists');
  await openFirstCard();
  await page.waitForSelector('.detail-hero h1');
  await idle(1000);
  await shot('artist');
  await back();

  // Podcast detail
  await searchFor('The Daily');
  await chip('Podcasts');
  await openFirstCard();
  await page.waitForSelector('.detail-hero h1');
  await idle(1000);
  await shot('podcast');
  await back();

  // Download one song, then capture Downloads.
  const targetTitle = 'Tainu Khabar Nahi (From';
  let downloaded;
  for (let attempt = 1; attempt <= 3 && !downloaded; attempt += 1) {
    await searchFor('Tainu Khabar Nahi');
    await chip('Songs');
    await idle(500);
    const row = page.locator('.search-page .track-row', { hasText: targetTitle }).first();
    await row.hover();
    await row.locator('.track-more').click();
    await page.waitForSelector('.context-menu');
    await page.locator('.context-menu .menu-item').filter({ hasText: /^Download$/ }).first().click();
    for (let tick = 0; tick < 60; tick += 1) {
      await page.waitForTimeout(1500);
      const list = await page.evaluate(() => window.auralis.library.getDownloads());
      const entry = list.find((item) => item.track.title.includes(targetTitle));
      if (entry?.status === 'done') {
        downloaded = entry;
        break;
      }
      if (entry?.status === 'error') {
        console.log(`[download] attempt ${attempt} failed: ${entry.error || 'unknown error'}`);
        break;
      }
    }
  }
  if (!downloaded) throw new Error('download did not complete');
  await sidebar('Library');
  await page.waitForSelector('.library-page');
  await page.locator('.library-tab', { hasText: 'Downloads' }).first().click();
  await idle(600);
  await page.getByRole('button', { name: 'Manage downloads' }).click();
  await page.waitForSelector('.downloads-page');
  await idle(700);
  await shot('downloads');

  // Settings
  await sidebar('Settings');
  await page.waitForSelector('.settings-page');
  await idle(700);
  await shot('settings');
} catch (error) {
  console.error('[failure]', error?.message || error);
  if (page) await page.screenshot({ path: failureShot }).catch(() => {});
  console.error('failure screenshot:', failureShot);
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
}
