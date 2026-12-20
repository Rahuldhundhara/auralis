import { create } from 'zustand';
import type { UpdateInfo } from '@shared/types';

type Phase = 'idle' | 'downloading' | 'ready' | 'installing' | 'error';

interface UpdateState {
  info: UpdateInfo | null;
  gateOpen: boolean;
  phase: Phase;
  progress: number;
  error?: string;
  checkOnLaunch: () => Promise<void>;
  checkNow: () => Promise<'update-found' | 'no-update'>;
  openGate: () => void;
  startDownload: () => Promise<void>;
  install: () => Promise<void>;
}

let subscribed = false;
let launchChecked = false;

function subscribeProgress(): void {
  if (subscribed || typeof window.auralis?.updates?.onProgress !== 'function') return;
  subscribed = true;
  window.auralis.updates.onProgress((progress) => {
    useUpdateStore.setState({
      progress: progress.total > 0 ? Math.min(1, progress.received / progress.total) : 0,
      phase: progress.done ? 'ready' : 'downloading',
    });
  });
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  info: null,
  gateOpen: false,
  phase: 'idle',
  progress: 0,

  checkOnLaunch: async () => {
    if (launchChecked || get().info) return;
    launchChecked = true;
    subscribeProgress();
    let info: UpdateInfo | null = null;
    try {
      info = await window.auralis.updates.check();
    } catch {
      info = null;
    }
    if (!info) return;
    // A downloaded copy must be updated before the app is used so fixes to
    // playback, lyrics or sync reach users immediately.
    set({ info, gateOpen: true, phase: 'idle', progress: 0, error: undefined });
  },

  openGate: () => {
    if (get().info) set({ gateOpen: true });
  },

  checkNow: async () => {
    subscribeProgress();
    let info: UpdateInfo | null = null;
    try {
      info = await window.auralis.updates.check();
    } catch {
      info = null;
    }
    if (!info) return 'no-update';
    set({ info, gateOpen: true, phase: 'idle', progress: 0, error: undefined });
    return 'update-found';
  },

  startDownload: async () => {
    const { info } = get();
    if (!info || get().phase === 'downloading' || get().phase === 'installing') return;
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
