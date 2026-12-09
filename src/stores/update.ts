import { create } from 'zustand';
import { nativeJson } from '../android/http';
import { nativeBridge } from '../android/store';
import { toast } from './ui';

/** Published by each release; see docs/APP-UPDATES.md. */
const UPDATE_URL =
  'https://raw.githubusercontent.com/Rahuldhundhara/auralis/release/1.0.4-android/update.json';
const ONE_DAY = 24 * 60 * 60 * 1000;

export interface UpdateInfo {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256: string;
  notes?: string;
}

type UpdatePrompt = 'optional' | 'mandatory' | null;

interface UpdateState {
  available: UpdateInfo | null;
  prompt: UpdatePrompt;
  busy: boolean;
  progress: string;
  check: (force?: boolean) => Promise<void>;
  open: () => void;
  dismiss: () => void;
  install: () => Promise<void>;
  resumePendingInstall: () => void;
}

let lastCheck = 0;
const PENDING_INSTALL_KEY = 'auralis.update.pendingInstall';

function keyFor(versionCode: number): string {
  return `auralis.update.firstSeen.${versionCode}`;
}

function firstSeen(versionCode: number): number | null {
  try {
    const value = window.localStorage.getItem(keyFor(versionCode));
    return value ? Number(value) || null : null;
  } catch {
    return null;
  }
}

function remember(versionCode: number): void {
  try {
    window.localStorage.setItem(keyFor(versionCode), String(Date.now()));
  } catch {
    // Storage disabled: the dialog still appears on this launch.
  }
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  available: null,
  prompt: null,
  busy: false,
  progress: '',

  check: async (force = false) => {
    const now = Date.now();
    if (!force && now - lastCheck < 10 * 60 * 1000) return;
    lastCheck = now;
    try {
      const response = await fetch(UPDATE_URL, { cache: 'no-store' });
      if (!response.ok) return;
      const info = (await response.json()) as UpdateInfo;
      const current = nativeBridge()?.appVersionCode?.() ?? 10004;
      if (!(Number(info.versionCode) > current && info.apkUrl && info.sha256)) return;

      let seen = firstSeen(info.versionCode);
      if (!seen) {
        seen = Date.now();
        remember(info.versionCode);
        set({ available: info, prompt: 'optional' });
        get().resumePendingInstall();
        return;
      }
      set({
        available: info,
        // After a full day of postponing, the dialog can no longer be closed.
        prompt: Date.now() - seen >= ONE_DAY ? 'mandatory' : get().prompt,
      });
      // If the user granted install permission in Settings and came back,
      // finish the download automatically instead of asking again.
      get().resumePendingInstall();
    } catch {
      // Offline or GitHub unreachable: silently skip, try again later.
    }
  },

  open: () => {
    if (get().available && !get().prompt) set({ prompt: 'optional' });
  },

  dismiss: () => {
    if (get().prompt === 'optional') set({ prompt: null });
  },

  install: async () => {
    const info = get().available;
    if (!info || get().busy) return;
    set({ busy: true, progress: 'Downloading update…' });
    try {
      const result = await nativeJson<{ path: string; sha256: string; size: number }>('/__update/download', {
        url: info.apkUrl,
        sha256: info.sha256,
      });
      set({ progress: 'Opening installer…' });
      if (nativeBridge()?.canInstallUnknownApps?.() === false) {
        // Keep the prompt and the first-seen timestamp: the user will return
        // from the settings screen and the install must resume automatically.
        try {
          window.localStorage.setItem(PENDING_INSTALL_KEY, result.path);
        } catch {
          // ignore
        }
        nativeBridge()?.openInstallSettings?.();
        toast('Allow “Install unknown apps” for Auralis, then come back to finish the update.', 'info');
        return;
      }
      try {
        window.localStorage.setItem(PENDING_INSTALL_KEY, result.path);
      } catch {
        // ignore
      }
      // resumePendingInstall() bail-outs while busy; clear busy first so the
      // already-granted path actually opens the installer in this tap.
      set({ busy: false, progress: '' });
      get().resumePendingInstall();
    } catch (error: any) {
      toast(`Update failed: ${error?.message || error}`, 'error');
    } finally {
      set({ busy: false, progress: '' });
    }
  },

  resumePendingInstall: () => {
    const info = get().available;
    if (!info || get().busy) return;
    let path: string | null = null;
    try {
      path = window.localStorage.getItem(PENDING_INSTALL_KEY);
    } catch {
      path = null;
    }
    if (!path) return;
    if (nativeBridge()?.canInstallUnknownApps?.() === false) return;
    nativeBridge()?.installUpdate(path);
    try {
      window.localStorage.removeItem(PENDING_INSTALL_KEY);
      window.localStorage.removeItem(keyFor(info.versionCode));
    } catch {
      // ignore
    }
    set({ prompt: null });
    toast(`Auralis ${info.versionName} is installing. Confirm the install on the next screen.`, 'success');
  },
}));
