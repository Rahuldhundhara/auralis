import { create } from 'zustand';
import {
  GoogleAuthProvider,
  RecaptchaVerifier,
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { isAndroidShell } from '../lib/platform';
import { toast } from './ui';

export interface FirebaseProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}

type AuthMode = 'login' | 'signup';

interface AuthState {
  user: FirebaseProfile | null;
  /** True once Firebase has reported the initial auth state (or failed). */
  ready: boolean;
  busy: boolean;
  mode: AuthMode;
  confirmationResult: ConfirmationResult | null;
  init: () => () => void;
  setMode: (mode: AuthMode) => void;
  signUp: (name: string, email: string, password: string, confirm: string) => Promise<boolean>;
  signIn: (email: string, password: string) => Promise<boolean>;
  signInGoogle: () => Promise<boolean>;
  sendOtp: (phone: string) => Promise<boolean>;
  confirmOtp: (code: string) => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  logout: () => Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+[1-9]\d{6,14}$/;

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
    case 'auth/recaptcha-not-enabled':
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification failed. Check the authorised domains in Firebase Console.';
    default:
      return (error as { message?: string })?.message || 'Something went wrong. Please try again.';
  }
}

function notConfigured(): void {
  toast('Firebase is not configured. Fill in the VITE_FIREBASE_* values in .env.local and restart.', 'error');
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  ready: false,
  busy: false,
  mode: 'login',
  confirmationResult: null,

  init: () => {
    if (!auth) {
      set({ ready: true, user: null });
      return () => undefined;
    }

    const unsubscribe = onAuthStateChanged(
      auth,
      (next) => {
        set({ user: next ? profile(next) : null, ready: true, busy: false });
      },
      () => {
        set({ ready: true, user: null });
        toast('Could not restore your sign-in session.', 'error');
      },
    );

    // Android uses redirect-based Google sign-in because WebViews cannot
    // reliably open the Firebase auth popup. Finish any pending redirect.
    if (isAndroidShell) void getRedirectResult(auth).catch(() => undefined);

    return unsubscribe;
  },

  setMode: (mode) => set({ mode, confirmationResult: null }),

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
      set({ user: profile(credential.user), busy: false });
      toast('Account created. Welcome to Auralis!', 'success');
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
      set({ user: profile(credential.user), busy: false });
      toast(`Welcome back, ${profile(credential.user).displayName}.`, 'success');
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
      // WebViews cannot open the Firebase popup reliably; use a full redirect
      // there and let onAuthStateChanged deliver the signed-in user.
      if (isAndroidShell) await signInWithRedirect(auth, provider);
      else await signInWithPopup(auth, provider);
      set({ busy: Boolean(isAndroidShell) });
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  sendOtp: async (phone) => {
    if (!auth) {
      notConfigured();
      return false;
    }
    const clean = phone.trim();
    if (!PHONE_RE.test(clean)) {
      toast('Use international format, for example +919876543210.', 'error');
      return false;
    }

    set({ busy: true });
    try {
      // The container is rendered by the login screen. Invisible reCAPTCHA
      // still needs this element to exist in the DOM.
      const verifier = new RecaptchaVerifier(auth, 'auralis-recaptcha', {
        size: 'invisible',
        callback: () => undefined,
      });
      const result = await signInWithPhoneNumber(auth, clean, verifier);
      set({ confirmationResult: result, busy: false });
      toast('Verification code sent by SMS.', 'success');
      return true;
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
      return false;
    }
  },

  confirmOtp: async (code) => {
    const result = get().confirmationResult;
    if (!result) {
      toast('Request a verification code first.', 'error');
      return false;
    }
    const clean = code.trim();
    if (!/^\d{6}$/.test(clean)) {
      toast('Enter the 6-digit code from the SMS.', 'error');
      return false;
    }

    set({ busy: true });
    try {
      const credential = await result.confirm(clean);
      set({ user: profile(credential.user), busy: false, confirmationResult: null });
      toast('Signed in with your phone number.', 'success');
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
    try {
      await signOut(auth);
      set({ user: null, busy: false, mode: 'login', confirmationResult: null });
      toast('Signed out.', 'info');
    } catch (error) {
      set({ busy: false });
      toast(friendlyError(error), 'error');
    }
  },
}));
