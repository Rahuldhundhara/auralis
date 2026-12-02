import { create } from 'zustand';
import type { UpdaterState } from '../../shared/types';
import { toast } from './ui';

interface UpdaterStore {
  state: UpdaterState | null;
  dialogOpen: boolean;
  init: () => void;
  setDialogOpen: (open: boolean) => void;
  check: () => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  snooze: () => Promise<void>;
}

let initialized = false;

function insideSkipWindow(state: UpdaterState | null): boolean {
  if (!state?.update || !state.skippedUntil) return false;
  return state.skippedVersion === state.update.version && state.skippedUntil > Date.now();
}

/** The update dialog opens unless the user is inside a 24 hour skip window. */
function shouldAutoOpen(state: UpdaterState | null): boolean {
  if (!state?.update) return false;
  if (state.phase === 'idle' || state.phase === 'checking') return false;
  // Covers available, downloading, ready, installing and error phases. An error
  // after the window expires must reopen too, otherwise the update is optional.
  return !insideSkipWindow(state);
}

export const useUpdaterStore = create<UpdaterStore>((set, get) => ({
  state: null,
  dialogOpen: false,

  init: () => {
    if (initialized) return;
    const api = window.auralis?.updater;
    if (!api) return;
    initialized = true;

    const apply = (state: UpdaterState) => {
      set({ state });
      if (!state.update) {
        set({ dialogOpen: false });
        return;
      }
      if (shouldAutoOpen(state)) set({ dialogOpen: true });
    };

    api.onState(apply);
    void api
      .state()
      .then(apply)
      .catch((error) => console.warn('[updater] could not read state', error));

    // A skipped update becomes mandatory after 24 hours, even if the app stays
    // open the whole time.
    window.setInterval(() => {
      const state = get().state;
      if (state && shouldAutoOpen(state)) set({ dialogOpen: true });
    }, 60_000);
  },

  setDialogOpen: (open) => set({ dialogOpen: open }),

  check: async () => {
    try {
      const api = window.auralis?.updater;
      if (!api) return;
      const state = await api.check();
      set({ state });
      if (state.update && !insideSkipWindow(state)) set({ dialogOpen: true });
    } catch (error) {
      console.warn('[updater] check failed', error);
    }
  },

  download: async () => {
    const update = get().state?.update;
    if (!update) return;
    try {
      await window.auralis?.updater?.download(update.version);
    } catch (error: any) {
      toast(error?.message || 'Could not download the update.', 'error');
    }
  },

  install: async () => {
    try {
      await window.auralis?.updater?.install();
    } catch (error: any) {
      toast(error?.message || 'Could not install the update.', 'error');
      set({ dialogOpen: true });
    }
  },

  snooze: async () => {
    const update = get().state?.update;
    if (!update) return;
    try {
      const state = await window.auralis?.updater?.snooze(update.version);
      if (state) set({ state });
    } catch (error) {
      console.warn('[updater] could not snooze update', error);
    }
    set({ dialogOpen: false });
  },
}));
