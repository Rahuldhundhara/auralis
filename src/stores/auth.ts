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
  markOnboardingComplete,
  resendVerification,
  waitForAuthState,
  watchAuth,
  type AuralisUser,
} from '../lib/firebase';
import { clearLocalUserData } from '../lib/sync';
import { toast } from './ui';

export type AuthStatus = 'checking' | 'signedOut' | 'unverified' | 'signedIn';
export type WelcomeKind = 'back' | 'new';

interface AuthState {
  status: AuthStatus;
  user: AuralisUser | null;
  ready: boolean;
  syncReady: boolean;
  /** True once the profile has been read from Firestore for the current session. */
  profileReady: boolean;
  markSyncReady: () => void;
  welcomeName?: string;
  welcomeKind?: WelcomeKind;
  setProfile: (profile: Partial<AuralisUser>) => void;
  updateProfile: (profile: { name: string; photoUrl?: string; dateOfBirth?: string; gender?: string }) => Promise<void>;
  clearWelcome: () => void;
  completeOnboarding: () => Promise<void>;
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

/** Only existing accounts get the "Welcome back" overlay on sign-in. */
function backWelcome(user: AuralisUser): { welcomeName?: string; welcomeKind?: WelcomeKind } {
  if (!user.verified || user.onboardingPending === true) {
    return { welcomeName: undefined, welcomeKind: undefined };
  }
  return { welcomeName: user.name, welcomeKind: 'back' };
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'checking',
  user: null,
  ready: false,
  syncReady: false,
  profileReady: false,
  markSyncReady: () => set({ syncReady: true }),

  setProfile: (profile) =>
    set((state) => (state.user ? { user: { ...state.user, ...profile } } : {})),

  updateProfile: async (profile) => {
    await saveProfile(profile);
    set((state) => (state.user ? { user: { ...state.user, ...profile } } : {}));
    toast('Profile saved to your Auralis account.', 'success');
  },

  clearWelcome: () => set({ welcomeName: undefined, welcomeKind: undefined }),

  completeOnboarding: async () => {
    await markOnboardingComplete().catch(() => undefined);
    const name = get().user?.name || 'Listener';
    set((state) => ({
      user: state.user ? { ...state.user, onboardingPending: false } : state.user,
      welcomeName: name,
      welcomeKind: 'new',
    }));
  },

  init: async () => {
    if (initialized) return;
    initialized = true;
    try {
      if (!isFirebaseConfigured()) {
        set({ status: 'signedOut', user: null, ready: true, profileReady: true });
        return;
      }
      const redirected = await resumeRedirect().catch(() => null);
      if (!redirected) await waitForAuthState().catch(() => undefined);
      if (redirected) {
        set({
          status: redirected.verified ? 'signedIn' : 'unverified',
          user: redirected,
          ready: true,
          profileReady: true,
          ...backWelcome(redirected),
        });
      }
      unsubscribe = watchAuth((user) => {
        const previous = get().user;
        const sameUser = Boolean(user && previous?.uid === user.uid);
        const merged =
          user && sameUser
            ? {
                ...user,
                name: previous?.name || user.name,
                photoUrl: previous?.photoUrl,
                dateOfBirth: previous?.dateOfBirth,
                gender: previous?.gender,
                onboardingPending: previous?.onboardingPending,
              }
            : user;
        set((state) => ({
          status: user ? (user.verified ? 'signedIn' : 'unverified') : 'signedOut',
          user: merged,
          ready: true,
          syncReady: user ? state.syncReady : false,
          profileReady: user ? (sameUser ? state.profileReady : false) : true,
          ...(user ? {} : { welcomeName: undefined, welcomeKind: undefined }),
        }));
      });
      if (!redirected) {
        const restored = await loadProfile().catch(() => null);
        if (restored) {
          set((state) => ({
            status: restored.verified ? 'signedIn' : 'unverified',
            user: state.user?.uid === restored.uid ? { ...state.user, ...restored } : restored,
            ready: true,
            profileReady: true,
          }));
        } else {
          set({ profileReady: true });
        }
      }
      // watchAuth emits the current user immediately.
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      if (!get().ready) set({ ready: true, profileReady: true });
    } catch (error: any) {
      set({ status: 'signedOut', user: null, ready: true, profileReady: true });
      toast(message(error), 'error');
    }
  },

  login: async (email, password) => {
    try {
      // signInWithEmail performs the single Firestore check that tells us
      // whether this account is brand new or an existing listener.
      const user = await signInWithEmail(email.trim(), password);
      const welcome = backWelcome(user);
      set({
        status: user.verified ? 'signedIn' : 'unverified',
        user,
        profileReady: true,
        ...welcome,
      });
      toast(
        user.verified
          ? user.onboardingPending === true
            ? `Welcome to Auralis, ${user.name}.`
            : `Welcome back, ${user.name}.`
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
      set({
        status: 'unverified',
        user,
        profileReady: true,
        welcomeName: undefined,
        welcomeKind: undefined,
      });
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
        const welcome = backWelcome(user);
        set({
          status: user.verified ? 'signedIn' : 'unverified',
          user,
          profileReady: true,
          ...welcome,
        });
        toast(
          user.onboardingPending === true
            ? `Welcome to Auralis, ${user.name}.`
            : `Signed in as ${user.name}.`,
          'success',
        );
      }
      // A null result means a redirect is in progress; resumeRedirect() on the
      // next launch reads the profile and decides new vs existing from Firestore.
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
        set({ status: 'signedOut', user: null, profileReady: true });
        return;
      }
      const welcome = backWelcome(user);
      set({
        status: user.verified ? 'signedIn' : 'unverified',
        user,
        profileReady: true,
        ...welcome,
      });
      if (user.verified) {
        toast(
          user.onboardingPending === true
            ? `Welcome to Auralis, ${user.name}.`
            : 'Email verified. Welcome to Auralis.',
          'success',
        );
      } else toast('Still not verified. Open the link in your email and try again.', 'info');
    } catch (error: any) {
      toast(message(error), 'error');
    }
  },

  logout: async () => {
    try {
      await signOutFirebase();
      await clearLocalUserData();
      set({
        status: 'signedOut',
        user: null,
        welcomeName: undefined,
        welcomeKind: undefined,
        syncReady: false,
        profileReady: true,
      });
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
