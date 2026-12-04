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
}

let lastCheck = 0;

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
        return;
      }
      set({
        available: info,
        // After a full day of postponing, the dialog can no longer be closed.
        prompt: Date.now() - seen >= ONE_DAY ? 'mandatory' : get().prompt,
      });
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
      nativeBridge()?.installUpdate(result.path);
      try {
        window.localStorage.removeItem(keyFor(info.versionCode));
      } catch {
        // ignore
      }
      set({ prompt: null });
      toast(`Auralis ${info.versionName} downloaded. Confirm the install.`, 'success');
    } catch (error: any) {
      toast(`Update failed: ${error?.message || error}`, 'error');
    } finally {
      set({ busy: false, progress: '' });
    }
  },
}));
