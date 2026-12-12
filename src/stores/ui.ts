import { create } from 'zustand';
import type { LucideIcon } from 'lucide-react';
import type { LocalPlaylist, Track } from '@shared/types';

export interface MenuItem {
  label?: string;
  icon?: LucideIcon;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  separator?: boolean;
  submenu?: MenuItem[];
}

export type DialogState =
  | { type: 'create-playlist'; track?: Track }
  | { type: 'rename-playlist'; playlist: LocalPlaylist }
  | { type: 'add-to-playlist'; track: Track }
  | {
      type: 'confirm';
      title: string;
      message: string;
      confirmLabel?: string;
      danger?: boolean;
      onConfirm: () => void | Promise<void>;
    }
  | { type: 'recognition' }
  | { type: 'cookie' }
  | { type: 'yt-playlist'; track: Track }
  | { type: 'import-playlist' }
  | { type: 'edit-profile' }
  | { type: 'eq' };

export interface Toast {
  id: string;
  message: string;
  kind: 'info' | 'success' | 'error';
  action?: { label: string; onClick: () => void };
}

interface UiState {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (value: boolean) => void;

  queueOpen: boolean;
  setQueueOpen: (value: boolean) => void;
  nowPlayingOpen: boolean;
  setNowPlayingOpen: (value: boolean) => void;
  nowPlayingTab: 'lyrics' | 'queue' | 'about';
  setNowPlayingTab: (tab: 'lyrics' | 'queue' | 'about') => void;
  openNowPlaying: (tab?: 'lyrics' | 'queue' | 'about') => void;

  toasts: Toast[];
  toast: (message: string, kind?: Toast['kind'], action?: Toast['action']) => void;
  dismissToast: (id: string) => void;

  menu: { x: number; y: number; items: MenuItem[] } | null;
  openMenu: (x: number, y: number, items: MenuItem[]) => void;
  closeMenu: () => void;

  dialog: DialogState | null;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;

  /** Briefly spotlights the Glassy mode switch after the 1.0.8 intro. */
  glassySpotlight: boolean;
  spotlightGlassy: () => void;
  clearGlassySpotlight: () => void;
}

let toastCounter = 0;
let toastTimer: number | undefined;

export const useUiStore = create<UiState>((set, get) => {
  // Only one announcement is visible at a time. When it expires the next one
  // takes its place, so messages never stack on top of each other.
  const armToast = () => {
    if (toastTimer) window.clearTimeout(toastTimer);
    const active = get().toasts[0];
    if (!active) {
      toastTimer = undefined;
      return;
    }
    toastTimer = window.setTimeout(() => {
      toastTimer = undefined;
      get().dismissToast(active.id);
    }, active.action ? 3500 : 2600);
  };

  return {
  sidebarCollapsed: false,
  setSidebarCollapsed: (value) => set({ sidebarCollapsed: value }),

  queueOpen: false,
  setQueueOpen: (value) => set({ queueOpen: value }),
  nowPlayingOpen: false,
  setNowPlayingOpen: (value) => set({ nowPlayingOpen: value }),
  nowPlayingTab: 'queue',
  setNowPlayingTab: (tab) => set({ nowPlayingTab: tab }),
  openNowPlaying: (tab = 'queue') => set({ nowPlayingTab: tab, nowPlayingOpen: true }),

  toasts: [],
  toast: (message, kind = 'info', action) => {
    const id = `toast_${++toastCounter}`;
    const wasEmpty = get().toasts.length === 0;
    set((state) => ({ toasts: [...state.toasts, { id, message, kind, action }].slice(-20) }));
    if (wasEmpty) armToast();
  },
  dismissToast: (id) => {
    const wasActive = get().toasts[0]?.id === id;
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
    if (wasActive) armToast();
  },

  menu: null,
  openMenu: (x, y, items) => set({ menu: { x, y, items } }),
  closeMenu: () => set({ menu: null }),

  dialog: null,
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),

  glassySpotlight: false,
  spotlightGlassy: () => set({ glassySpotlight: true }),
  clearGlassySpotlight: () => set({ glassySpotlight: false }),
  };
});

export function toast(message: string, kind: Toast['kind'] = 'info', action?: Toast['action']) {
  useUiStore.getState().toast(message, kind, action);
}

export function confirmDialog(options: {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  useUiStore.getState().openDialog({ type: 'confirm', ...options });
}
