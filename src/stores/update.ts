import { create } from 'zustand';
import type { UpdateInfo } from '@shared/types';

const SKIP_KEY = 'auralis.update.skip';
const DAY_MS = 24 * 60 * 60 * 1000;

interface SkipRecord {
  version: string;
  at: number;
}

type Phase = 'idle' | 'downloading' | 'ready' | 'installing' | 'error';

interface UpdateState {
  info: UpdateInfo | null;
  gateOpen: boolean;
  mandatory: boolean;
  phase: Phase;
  progress: number;
  error?: string;
  checkOnLaunch: () => Promise<void>;
  checkNow: () => Promise<'update-found' | 'no-update'>;
  openGate: () => void;
  closeGate: () => void;
  skip: () => void;
  startDownload: () => Promise<void>;
  install: () => Promise<void>;
}

let subscribed = false;

function readSkip(): SkipRecord | null {
  try {
    const raw = localStorage.getItem(SKIP_KEY);
    return raw ? (JSON.parse(raw) as SkipRecord) : null;
  } catch {
    return null;
  }
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  info: null,
  gateOpen: false,
  mandatory: false,
  phase: 'idle',
  progress: 0,

  checkOnLaunch: async () => {
    if (get().info) return;
    if (!subscribed && typeof window.auralis?.updates?.onProgress === 'function') {
      subscribed = true;
      window.auralis.updates.onProgress((progress) => {
        set({
          progress: progress.total > 0 ? Math.min(1, progress.received / progress.total) : 0,
          phase: progress.done ? 'ready' : 'downloading',
        });
      });
    }
    let info: UpdateInfo | null = null;
    try {
      info = await window.auralis.updates.check();
    } catch {
      info = null;
    }
    if (!info) return;
    const skipped = readSkip();
    const sameVersionSkipped = skipped && skipped.version === info.version;
    const graceOver = sameVersionSkipped && Date.now() - skipped.at >= DAY_MS;
    set({
      info,
      mandatory: Boolean(graceOver),
      gateOpen: !sameVersionSkipped || Boolean(graceOver),
      phase: 'idle',
      progress: 0,
      error: undefined,
    });
  },

  openGate: () => set({ gateOpen: true }),
  closeGate: () => {
    if (!get().mandatory) set({ gateOpen: false });
  },

  checkNow: async () => {
    let info: UpdateInfo | null = null;
    try {
      info = await window.auralis.updates.check();
    } catch {
      info = null;
    }
    if (!info) return 'no-update';
    set({ info, gateOpen: true, mandatory: false, phase: 'idle', progress: 0, error: undefined });
    return 'update-found';
  },

  skip: () => {
    const { info, mandatory } = get();
    if (mandatory || !info) return;
    try {
      localStorage.setItem(SKIP_KEY, JSON.stringify({ version: info.version, at: Date.now() }));
    } catch {}
    set({ gateOpen: false });
  },

  startDownload: async () => {
    const { info } = get();
    if (!info || get().phase === 'downloading') return;
    set({ phase: 'downloading', progress: 0, error: undefined });
    try {
      await window.auralis.updates.download(info);
      set({ phase: 'ready', progress: 1 });
    } catch (error: any) {
      set({ phase: 'error', error: error?.message || String(error) });
    }
  },

  install: async () => {
    if (get().phase === 'installing') return;
    set({ phase: 'installing', error: undefined });
    try {
      await window.auralis.updates.install();
      // A successful install restarts the app; reaching this line means the
      // installer was opened (macOS) or is still running.
      set({ phase: 'ready' });
    } catch (error: any) {
      set({ phase: 'error', error: error?.message || String(error) });
    }
  },
}));
