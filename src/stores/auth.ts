import { create } from 'zustand';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { isAndroidShell } from '../lib/platform';
import { toast } from './ui';
import { useCloudStore } from './cloud';
import { useAppStore } from './app';
import { usePlayerStore } from './player';

export interface FirebaseProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}

type AuthMode = 'login' | 'signup';

interface AuthState {
  user: FirebaseProfile | null;
  /** Email/password users must verify their real inbox before entering the app. */
  emailVerified: boolean;
  /** True once Firebase has reported the initial auth state (or failed). */
  ready: boolean;
  busy: boolean;
  mode: AuthMode;
  init: () => () => void;
  setMode: (mode: AuthMode) => void;
  signUp: (name: string, email: string, password: string, confirm: string) => Promise<boolean>;
  signIn: (email: string, password: string) => Promise<boolean>;
  signInGoogle: () => Promise<boolean>;
  verifyEmail: () => Promise<boolean>;
  resendVerification: () => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  logout: () => Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function profile(user: User): FirebaseProfile {
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || user.email?.split('@')[0] || 'Listener',
    photoURL: user.photoURL || null,
  };
}

function friendlyError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'This email is already registered. Try signing in instead.';
    case 'auth/invalid-email':
      return 'That email address does not look right.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/user-not-found':
      return 'No account found for this email. Create one first.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email or password is incorrect.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'No internet connection. Check your network and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in is already in progress.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorised in Firebase. Add localhost and 127.0.0.1 in Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/invalid-verification-code':
      return 'That code is wrong or has expired. Request a new one.';
    case 'auth/code-expired':
      return 'That code expired. Request a new one.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is disabled in Firebase Console → Authentication → Sign-in method.';
    default:
      return (error as { message?: string })?.message || 'Something went wrong. Please try again.';
  }
}

function notConfigured(): void {
  toast('Firebase is not configured. Fill in the VITE_FIREBASE_* values in .env.local and restart.', 'error');
}

/** Google sign-in bypasses our signup form, so make sure its profile exists too. */
async function ensureProfile(user: User): Promise<void> {
  if (!db) return;
  const ref = doc(db, 'users', user.uid);
  const existing = await getDoc(ref);
  if (existing.exists()) return;
  await setDoc(ref, {
    name: user.displayName || user.email?.split('@')[0] || 'Listener',
    email: user.email || '',
    uid: user.uid,
    createdAt: serverTimestamp(),
  });
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  emailVerified: false,
  ready: false,
  busy: false,
  mode: 'login',

  init: () => {
    if (!auth) {
      set({ ready: true, user: null });
      return () => undefined;
    }

    const unsubscribe = onAuthStateChanged(
      auth,
      (next) => {
        const previousUid = get().user?.uid ?? null;
        const nextUid = next?.uid ?? null;
        set({
          user: next ? profile(next) : null,
          emailVerified: next ? next.emailVerified : false,
          ready: true,
          busy: false,
        });
        void (async () => {
          if (previousUid === nextUid) {
            useCloudStore.getState().connect(nextUid);
          } else {
            // Stop old listeners before touching the library so a late
            // snapshot from the previous UID can never repopulate it.
            useCloudStore.getState().connect(null);
            const switched = await useAppStore.getState().switchIdentity(nextUid);
            // A cold start with the same stored account keeps its restored
            // queue; a real sign-in/sign-out always stops playback.
            if (switched || previousUid) usePlayerStore.getState().resetForIdentity();
            useCloudStore.getState().connect(nextUid);
            if (nextUid) {
              const taste = await useCloudStore.getState().loadTaste();
              if (taste) useAppStore.getState().applyCloudTaste(taste);
            }
          }
          if (next) void ensureProfile(next).catch(() => undefined);
        })();
      },
      () => {
        set({ ready: true, user: null });
        toast('Could not restore your sign-in session.', 'error');
      },
    );

    // Android uses redirect-based Google sign-in because WebViews cannot
    // reliably open the Firebase auth popup. Finish any pending redirect.
    if (isAndroidShell) void getRedirectResult(auth).catch(() => undefined);

    // Desktop: the OAuth runs in the user's own browser (which already has
    // their Google session), and the ID token arrives over the local bridge.
    const authInstance = auth;
    const offToken = window.auralis?.events?.onGoogleToken?.((token: string) => {
      void signInWithCredential(authInstance, GoogleAuthProvider.credential(token))
        .then((credential) => {
          set({
            user: profile(credential.user),
            emailVerified: credential.user.emailVerified,
            busy: false,
          });
          toast(`Welcome back, ${profile(credential.user).displayName}.`, 'success');
        })
        .catch((error) => {
          set({ busy: false });
          toast(friendlyError(error), 'error');
        });
    });

    return () => {
      unsubscribe();
      offToken?.();
    };
  },

  setMode: (mode) => set({ mode, emailVerified: false }),

  signUp: async (name, email, password, confirm) => {
    if (!auth || !db) {
      notConfigured();
      return false;
    }
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (!cleanName) {
      toast('Please enter your name.', 'error');
      return false;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      toast('Enter a valid email address.', 'error');
      return false;
    }
    if (password.length < 6) {
      toast('Password must be at least 6 characters.', 'error');
      return false;
    }
    if (password !== confirm) {
      toast('Passwords do not match.', 'error');
      return false;
    }

    set({ busy: true });
    try {
      const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(credential.user, { displayName: cleanName });
      await setDoc(doc(db, 'users', credential.user.uid), {
        name: cleanName,
        email: credential.user.email || cleanEmail,
        uid: credential.user.uid,
        createdAt: serverTimestamp(),
      });
      // Send a verification link so a real mailbox is required to continue.
      await sendEmailVerification(credential.user);
      set({ user: profile(credential.user), emailVerified: false, busy: false });
      toast(`Verification email sent to ${cleanEmail}. Check your inbox.`, 'success');
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  signIn: async (email, password) => {
    if (!auth) {
      notConfigured();
      return false;
    }
    const cleanEmail = email.trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      toast('Enter a valid email address.', 'error');
      return false;
    }
    if (password.length < 6) {
      toast('Password must be at least 6 characters.', 'error');
      return false;
    }

    set({ busy: true });
    try {
      const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);
      set({ user: profile(credential.user), emailVerified: credential.user.emailVerified, busy: false });
      if (!credential.user.emailVerified) toast('Please verify your email before continuing.', 'info');
      else toast(`Welcome back, ${profile(credential.user).displayName}.`, 'success');
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  signInGoogle: async () => {
    if (!auth) {
      notConfigured();
      return false;
    }
    set({ busy: true });
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      if (isAndroidShell) {
        // WebViews cannot open the Firebase popup reliably; use a full redirect
        // there and let onAuthStateChanged deliver the signed-in user.
        await signInWithRedirect(auth, provider);
        set({ busy: true });
        return true;
      }

      // Desktop: a small Chrome-style popup owned by the app. It shows only
      // the saved Gmail accounts and closes itself once one is chosen — no
      // full browser window is opened.
      const credential = await signInWithPopup(auth, provider);
      set({
        user: profile(credential.user),
        emailVerified: credential.user.emailVerified,
        busy: false,
      });
      toast(`Welcome back, ${profile(credential.user).displayName}.`, 'success');
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  verifyEmail: async () => {
    if (!auth?.currentUser) return false;
    set({ busy: true });
    try {
      await auth.currentUser.reload();
      const verified = Boolean(auth.currentUser.emailVerified);
      set({ emailVerified: verified, busy: false });
      if (verified) toast('Email verified. Welcome to Auralis!', 'success');
      else toast('Not verified yet. Open the link in your email and try again.', 'info');
      return verified;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  resendVerification: async () => {
    if (!auth?.currentUser) return false;
    set({ busy: true });
    try {
      await sendEmailVerification(auth.currentUser);
      set({ busy: false });
      toast('Verification email sent again.', 'success');
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  resetPassword: async (email) => {
    if (!auth) {
      notConfigured();
      return false;
    }
    const cleanEmail = email.trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      toast('Enter a valid email address.', 'error');
      return false;
    }
    set({ busy: true });
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      set({ busy: false });
      toast('Password reset link sent. Check your inbox.', 'success');
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  logout: async () => {
    if (!auth) return;
    set({ busy: true });
    // Stop the audio and clear the restored queue the moment sign-out starts.
    usePlayerStore.getState().resetForIdentity();
    useCloudStore.getState().connect(null);
    await useAppStore.getState().switchIdentity(null);
    try {
      await signOut(auth);
      useCloudStore.getState().connect(null);
      set({ user: null, emailVerified: false, busy: false, mode: 'login' });
      toast('Signed out.', 'info');
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
    }
  },
}));
