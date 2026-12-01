import { create } from 'zustand';
import { nativeJson } from '../android/http';
import { nativeBridge } from '../android/store';
import { toast } from './ui';

/** Published by each release; see docs/APP-UPDATES.md. */
const UPDATE_URL =
  'https://raw.githubusercontent.com/Rahuldhundhara/auralis/release/1.0.4-android/update.json';

export interface UpdateInfo {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256: string;
  notes?: string;
}

interface UpdateState {
  available: UpdateInfo | null;
  busy: boolean;
  progress: string;
  check: () => Promise<void>;
  install: () => Promise<void>;
}

let lastCheck = 0;

export const useUpdateStore = create<UpdateState>((set, get) => ({
  available: null,
  busy: false,
  progress: '',

  check: async () => {
    const now = Date.now();
    if (now - lastCheck < 10 * 60 * 1000) return;
    lastCheck = now;
    try {
      const response = await fetch(UPDATE_URL, { cache: 'no-store' });
      if (!response.ok) return;
      const info = (await response.json()) as UpdateInfo;
      const current = nativeBridge()?.appVersionCode?.() ?? 10004;
      if (Number(info.versionCode) > current && info.apkUrl && info.sha256) {
        set({ available: info });
      }
    } catch {
      // Offline or GitHub unreachable: silently skip, try again later.
    }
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
      toast(`Auralis ${info.versionName} downloaded. Confirm the install.`, 'success');
    } catch (error: any) {
      toast(`Update failed: ${error?.message || error}`, 'error');
    } finally {
      set({ busy: false, progress: '' });
    }
  },
}));
