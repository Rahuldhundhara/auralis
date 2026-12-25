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
let launchCheckInFlight = false;
let launchRetryTimer: number | undefined;
let launchRetryDelay = 5_000;

function subscribeProgress(): void {
  if (subscribed || typeof window.auralis?.updates?.onProgress !== 'function') return;
  subscribed = true;
  window.auralis.updates.onProgress((progress) => {
    // A late progress event must never replace an install error or restart in
    // progress with a stale "downloading" state.
    const phase = useUpdateStore.getState().phase;
    if (phase === 'installing' || phase === 'error') return;
    useUpdateStore.setState({
      progress: progress.total > 0 ? Math.min(1, progress.received / progress.total) : 0,
      phase: progress.done ? 'ready' : 'downloading',
    });
  });
}

function clearLaunchRetry(): void {
  if (launchRetryTimer !== undefined) {
    window.clearTimeout(launchRetryTimer);
    launchRetryTimer = undefined;
  }
}

function scheduleLaunchRetry(): void {
  if (launchChecked || launchRetryTimer !== undefined) return;
  const delay = launchRetryDelay;
  launchRetryDelay = Math.min(60_000, launchRetryDelay * 2);
  launchRetryTimer = window.setTimeout(() => {
    launchRetryTimer = undefined;
    void useUpdateStore.getState().checkOnLaunch();
  }, delay);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (launchChecked || useUpdateStore.getState().info) return;
    clearLaunchRetry();
    launchRetryDelay = 5_000;
    void useUpdateStore.getState().checkOnLaunch();
  });
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  info: null,
  gateOpen: false,
  phase: 'idle',
  progress: 0,

  checkOnLaunch: async () => {
    if (launchChecked || launchCheckInFlight || get().info) return;
    launchCheckInFlight = true;
    subscribeProgress();
    try {
      const info = await window.auralis.updates.check();
      clearLaunchRetry();
      launchRetryDelay = 5_000;
      launchChecked = true;
      if (!info) return;
      // A downloaded copy must be updated before the app is used so fixes to
      // playback, lyrics or sync reach users immediately.
      set({ info, gateOpen: true, phase: 'idle', progress: 0, error: undefined });
    } catch {
      // Offline, rate-limited or temporarily failing checks must keep retrying
      // until a version result is known so old installs cannot skip updates.
      scheduleLaunchRetry();
    } finally {
      launchCheckInFlight = false;
    }
  },

  openGate: () => {
    if (get().info) set({ gateOpen: true });
  },

  checkNow: async () => {
    subscribeProgress();
    const info = await window.auralis.updates.check();
    clearLaunchRetry();
    launchRetryDelay = 5_000;
    launchChecked = true;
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
      set({ phase: 'ready', progress: 1, error: undefined });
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
      // Keep the verified download ready so installation can be retried
      // without downloading a potentially large update again.
      set({ phase: 'ready', error: error?.message || String(error) });
    }
  },
}));
