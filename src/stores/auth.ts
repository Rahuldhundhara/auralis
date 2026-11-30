import { create } from 'zustand';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  setPersistence,
  signInWithPopup,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signOut,
  updateProfile,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, firebaseConfigured } from '../lib/firebase';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  provider: string;
  emailVerified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface AuthState {
  initializing: boolean;
  configured: boolean;
  user: User | null;
  profile: UserProfile | null;
  confirmation: ConfirmationResult | null;
  error?: string;
  subscribe: () => () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  sendPhoneCode: (phone: string, container: HTMLElement) => Promise<void>;
  verifyPhoneCode: (code: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

function profileFrom(user: User, name?: string): UserProfile {
  return {
    uid: user.uid,
    name: name || user.displayName || user.email?.split('@')[0] || 'Auralis listener',
    email: user.email || '',
    photoURL: user.photoURL || undefined,
    provider: user.providerData[0]?.providerId || 'password',
    emailVerified: user.emailVerified,
    updatedAt: serverTimestamp(),
  };
}

async function saveProfile(user: User, name?: string, isNew = false): Promise<UserProfile> {
  if (!db) throw new Error('Firestore is not configured.');
  const profile = profileFrom(user, name);
  const data: UserProfile & { createdAt?: unknown } = isNew
    ? { ...profile, createdAt: serverTimestamp() }
    : profile;
  await setDoc(doc(db, 'users', user.uid), data, { merge: true });
  return data;
}

function message(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  const known: Record<string, string> = {
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/missing-password': 'Enter your password.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/email-already-in-use': 'An account already exists with this email.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/user-not-found': 'No account found for this email.',
    'auth/wrong-password': 'Password is incorrect.',
    'auth/too-many-requests': 'Too many attempts. Please try again later.',
    'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
    'auth/invalid-verification-code': 'Incorrect OTP. Try again.',
    'auth/code-expired': 'This OTP expired. Request a new one.',
  };
  return known[code] || (error as Error)?.message || 'Authentication failed.';
}

let recaptcha: RecaptchaVerifier | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  initializing: true,
  configured: firebaseConfigured && Boolean(auth),
  user: null,
  profile: null,
  confirmation: null,

  subscribe: () => {
    if (!auth || !firebaseConfigured) {
      set({ initializing: false });
      return () => undefined;
    }
    let active = true;
    void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      if (!user) {
        set({ user: null, profile: null, initializing: false });
        return;
      }
      try {
        const profile = await saveProfile(user);
        if (active) set({ user, profile, initializing: false, error: undefined });
      } catch {
        if (active) set({ user, profile: profileFrom(user), initializing: false });
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  },

  signIn: async (email, password) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      const { user } = await signInWithEmailAndPassword(auth, email.trim(), password);
      const profile = await saveProfile(user);
      set({ user, profile, error: undefined });
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  signUp: async (name, email, password) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      const { user } = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name.trim() && name.trim() !== user.displayName) {
        await updateProfile(user, { displayName: name.trim() });
      }
      const profile = await saveProfile({ ...user, displayName: name.trim() }, name.trim(), true);
      set({ user: { ...user, displayName: name.trim() }, profile, error: undefined });
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  signInWithGoogle: async () => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const { user } = await signInWithPopup(auth, provider);
      const profile = await saveProfile(user, undefined, true);
      set({ user, profile, error: undefined });
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  sendPhoneCode: async (phone, container) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      recaptcha?.clear();
      recaptcha = new RecaptchaVerifier(auth, container, { size: 'invisible' });
      const confirmation = await signInWithPhoneNumber(auth, phone.trim(), recaptcha);
      set({ confirmation, error: undefined });
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  verifyPhoneCode: async (code) => {
    const confirmation = get().confirmation;
    if (!confirmation) throw new Error('Request an OTP first.');
    try {
      const { user } = await confirmation.confirm(code.trim());
      const profile = await saveProfile(user, undefined, true);
      set({ user, profile, confirmation: null, error: undefined });
      recaptcha?.clear();
      recaptcha = null;
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  sendPasswordReset: async (email) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      await sendPasswordResetEmail(auth, email.trim());
      set({ error: undefined });
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  logout: async () => {
    if (!auth) return;
    await signOut(auth);
    recaptcha?.clear();
    recaptcha = null;
    set({ user: null, profile: null, confirmation: null });
  },
}));
