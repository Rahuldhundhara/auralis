import { create } from 'zustand';
import {
  isFirebaseConfigured,
  resumeRedirect,
  signInWithEmail,
  signInWithGoogle,
  signInWithGoogleNative,
  signOutFirebase,
  signUpWithEmail,
  sendReset,
  refreshUser,
  loadProfile,
  saveProfile,
  resendVerification,
  syncCurrentUserDoc,
  watchAuth,
  type AuralisUser,
} from '../lib/firebase';
import { clearLocalUserData } from '../lib/sync';
import { toast } from './ui';

export type AuthStatus = 'checking' | 'signedOut' | 'unverified' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  user: AuralisUser | null;
  ready: boolean;
  syncReady: boolean;
  markSyncReady: () => void;
  welcomeName?: string;
  setProfile: (profile: Partial<AuralisUser>) => void;
  updateProfile: (profile: { name: string; photoUrl?: string; dateOfBirth?: string; gender?: string }) => Promise<void>;
  clearWelcome: () => void;
  init: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  google: () => Promise<void>;
  reset: (email: string) => Promise<void>;
  resend: () => Promise<void>;
  checkVerification: () => Promise<void>;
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
  if (code.includes('internal-error')) return 'Google sign-in could not start. Try again in a moment.';
  return error?.message || 'Something went wrong. Please try again.';
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'checking',
  user: null,
  ready: false,
  syncReady: false,
  markSyncReady: () => set({ syncReady: true }),

  setProfile: (profile) =>
    set((state) => (state.user ? { user: { ...state.user, ...profile } } : {})),

  updateProfile: async (profile) => {
    await saveProfile(profile);
    set((state) => (state.user ? { user: { ...state.user, ...profile } } : {}));
    toast('Profile saved to your Auralis account.', 'success');
  },

  clearWelcome: () => set({ welcomeName: undefined }),

  init: async () => {
    if (initialized) return;
    initialized = true;
    try {
      if (!isFirebaseConfigured()) {
        set({ status: 'signedOut', user: null, ready: true });
        return;
      }
      const redirected = await resumeRedirect().catch(() => null);
      if (redirected) set({ status: redirected.verified ? 'signedIn' : 'unverified', user: redirected, ready: true });
      unsubscribe = watchAuth((user) => {
        if (user) void syncCurrentUserDoc().catch(() => {});
        const previous = get().user;
        const merged =
          user && previous?.uid === user.uid
            ? {
                ...user,
                photoUrl: previous.photoUrl,
                dateOfBirth: previous.dateOfBirth,
                gender: previous.gender,
              }
            : user;
        set({
          status: user ? (user.verified ? 'signedIn' : 'unverified') : 'signedOut',
          user: merged,
          ready: true,
          syncReady: user ? get().syncReady : false,
        });
      });
      const restored = await loadProfile().catch(() => null);
      if (restored) {
        set((state) => ({
          user: state.user?.uid === restored.uid ? { ...state.user, ...restored } : state.user,
        }));
      }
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
      const signed = await signInWithEmail(email.trim(), password);
      const user = (await loadProfile().catch(() => null)) || signed;
      set({ status: user.verified ? 'signedIn' : 'unverified', user, syncReady: false, welcomeName: user.verified ? user.name : undefined });
      toast(
        user.verified
          ? `Welcome back, ${user.name}.`
          : `Verify your email (${user.email}) before continuing.`,
        user.verified ? 'success' : 'info',
      );
    } catch (error: any) {
      toast(message(error), 'error');
      throw error;
    }
  },

  signup: async (name, email, password) => {
    try {
      const user = await signUpWithEmail(name, email, password);
      set({ status: 'unverified', user, welcomeName: undefined });
      toast(`Account created. Check ${user.email} for the verification link.`, 'success');
    } catch (error: any) {
      toast(message(error), 'error');
      throw error;
    }
  },

  google: async () => {
    try {
      const native = await signInWithGoogleNative().catch(() => null);
      const user = native || (await signInWithGoogle());
      if (user) {
        const profile = (await loadProfile().catch(() => null)) || user;
        set({ status: profile.verified ? 'signedIn' : 'unverified', user: profile, syncReady: false, welcomeName: profile.verified ? profile.name : undefined });
        toast(`Signed in as ${profile.name}.`, 'success');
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

  resend: async () => {
    try {
      await resendVerification();
      toast('Verification email sent again.', 'success');
    } catch (error: any) {
      toast(message(error), 'error');
    }
  },

  checkVerification: async () => {
    try {
      const user = await refreshUser();
      if (!user) {
        set({ status: 'signedOut', user: null });
        return;
      }
      set({ status: user.verified ? 'signedIn' : 'unverified', user });
      if (user.verified) toast('Email verified. Welcome to Auralis.', 'success');
      else toast('Still not verified. Open the link in your email and try again.', 'info');
    } catch (error: any) {
      toast(message(error), 'error');
    }
  },

  logout: async () => {
    try {
      await signOutFirebase();
      await clearLocalUserData();
      set({ status: 'signedOut', user: null, welcomeName: undefined, syncReady: false });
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
