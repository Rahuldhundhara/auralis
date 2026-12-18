import { useSyncExternalStore } from 'react';

/**
 * Temporary Christmas branding is active through 10 Jan 2027 and reverts to
 * the original logo at local midnight starting 11 Jan 2027.
 */
export const CHRISTMAS_THEME_CUTOFF_MS = new Date(2027, 0, 11, 0, 0, 0, 0).getTime();

export const BRAND_ICON_ORIGINAL = './icon.png';
export const BRAND_ICON_CHRISTMAS = './holiday/icon-christmas.png';
export const HOME_LOGO_ORIGINAL = './icon-logo-transparent.png';
export const HOME_LOGO_CHRISTMAS = './holiday/icon-logo-transparent-christmas.png';

function computeChristmasTheme(): boolean {
  return Date.now() < CHRISTMAS_THEME_CUTOFF_MS;
}

let christmasActive = computeChristmasTheme();
const listeners = new Set<() => void>();
let timer: number | undefined;

function notify(): void {
  for (const listener of listeners) listener();
}

function recheck(scheduleNext: boolean): void {
  const next = computeChristmasTheme();
  if (next !== christmasActive) {
    christmasActive = next;
    notify();
  }
  if (!scheduleNext) return;
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  const remaining = CHRISTMAS_THEME_CUTOFF_MS - Date.now();
  if (remaining > 0) {
    // setTimeout caps at ~24.8 days; re-arm in chunks so a window left open
    // across the cutoff still flips exactly when the local date changes.
    timer = window.setTimeout(
      () => recheck(true),
      Math.min(remaining + 50, 6 * 60 * 60 * 1000),
    );
  }
}

function handleWake(): void {
  recheck(true);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    recheck(true);
    window.addEventListener('focus', handleWake);
    document.addEventListener('visibilitychange', handleWake);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener('focus', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    }
  };
}

function getSnapshot(): boolean {
  return christmasActive;
}

export function christmasThemeActive(): boolean {
  const next = computeChristmasTheme();
  if (next !== christmasActive) christmasActive = next;
  return christmasActive;
}

export function useChristmasTheme(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function brandIconSrc(christmas = christmasThemeActive()): string {
  return christmas ? BRAND_ICON_CHRISTMAS : BRAND_ICON_ORIGINAL;
}

export function homeLogoBgSrc(christmas = christmasThemeActive()): string {
  return christmas ? HOME_LOGO_CHRISTMAS : HOME_LOGO_ORIGINAL;
}

export function useBrandIcon(): string {
  return useChristmasTheme() ? BRAND_ICON_CHRISTMAS : BRAND_ICON_ORIGINAL;
}

export function useHomeLogoBg(): string {
  return useChristmasTheme() ? HOME_LOGO_CHRISTMAS : HOME_LOGO_ORIGINAL;
}
