import { create } from 'zustand';
import {
  isFirebaseConfigured,
  resumeRedirect,
  signInWithEmail,
  signInWithGoogle,
  signOutFirebase,
  signUpWithEmail,
  sendReset,
  watchAuth,
  type AuralisUser,
} from '../lib/firebase';
import { toast } from './ui';

export type AuthStatus = 'checking' | 'signedOut' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  user: AuralisUser | null;
  ready: boolean;
  init: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  google: () => Promise<void>;
  reset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

let initialized = false;
let unsubscribe: (() => void) | null = null;

function message(error: any): string {
  const code = String(error?.code || '');
  if (code.includes('invalid-email')) return 'That email address is not valid.';
  if (code.includes('user-disabled')) return 'This account has been disabled.';
  if (code.includes('user-not-found')) return 'No account found for that email.';
  if (code.includes('wrong-password')) return 'Incorrect password. Try again.';
  if (code.includes('email-already-in-use')) return 'An account already exists with that email.';
  if (code.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (code.includes('network-request-failed')) return 'No internet connection. Check your connection and retry.';
  if (code.includes('popup-blocked')) return 'Google sign-in was blocked. Try again.';
  return error?.message || 'Something went wrong. Please try again.';
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'checking',
  user: null,
  ready: false,

  init: async () => {
    if (initialized) return;
    initialized = true;
    try {
      if (!isFirebaseConfigured()) {
        set({ status: 'signedOut', user: null, ready: true });
        return;
      }
      const redirected = await resumeRedirect().catch(() => null);
      if (redirected) set({ status: 'signedIn', user: redirected, ready: true });
      unsubscribe = watchAuth((user) => {
        set({ status: user ? 'signedIn' : 'signedOut', user, ready: true });
      });
      // watchAuth emits the current user immediately.
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      if (!get().ready) set({ ready: true });
    } catch (error: any) {
      set({ status: 'signedOut', user: null, ready: true });
      toast(message(error), 'error');
    }
  },

  login: async (email, password) => {
    try {
      const user = await signInWithEmail(email.trim(), password);
      set({ status: 'signedIn', user });
      toast(`Welcome back, ${user.name}.`, 'success');
    } catch (error: any) {
      toast(message(error), 'error');
      throw error;
    }
  },

  signup: async (name, email, password) => {
    try {
      const user = await signUpWithEmail(name, email, password);
      set({ status: 'signedIn', user });
      toast(`Account created for ${user.email}.`, 'success');
    } catch (error: any) {
      toast(message(error), 'error');
      throw error;
    }
  },

  google: async () => {
    try {
      const user = await signInWithGoogle();
      if (user) {
        set({ status: 'signedIn', user });
        toast(`Signed in as ${user.name}.`, 'success');
      }
      // A null result means a redirect is in progress; the auth watcher
      // will update the status when the WebView returns.
    } catch (error: any) {
      toast(message(error), 'error');
      throw error;
    }
  },

  reset: async (email) => {
    try {
      await sendReset(email.trim());
      toast(`Password reset link sent to ${email.trim()}.`, 'success');
    } catch (error: any) {
      toast(message(error), 'error');
      throw error;
    }
  },

  logout: async () => {
    try {
      await signOutFirebase();
      set({ status: 'signedOut', user: null });
      toast('Signed out of your Auralis account.', 'success');
    } catch (error: any) {
      toast(message(error), 'error');
    }
  },
}));

export function stopAuthWatcher() {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
}
