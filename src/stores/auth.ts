import { create } from 'zustand';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithRedirect,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, firebaseConfigured } from '../lib/firebase';
import { usePlayerStore } from './player';
import { useCloudStore } from './cloud';
import { useNavStore } from './nav';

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
  error?: string;
  subscribe: () => () => void;
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  signUp: (name: string, email: string, password: string, remember?: boolean) => Promise<void>;
  signInWithGoogle: (remember?: boolean) => Promise<void>;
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
  // Firestore rejects undefined field values. Photo-less/password accounts
  // otherwise fail the whole profile write with an invalid-data error.
  const clean = Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  ) as UserProfile & { createdAt?: unknown };
  await setDoc(doc(db, 'users', user.uid), clean, { merge: true });
  return clean;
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

export const useAuthStore = create<AuthState>((set, get) => ({
  initializing: true,
  configured: firebaseConfigured && Boolean(auth),
  user: null,
  profile: null,

  subscribe: () => {
    if (!auth || !firebaseConfigured) {
      set({ initializing: false });
      return () => undefined;
    }
    let active = true;
    void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
    void getRedirectResult(auth).catch(() => undefined);
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      if (!user) {
        set({ user: null, profile: null, initializing: false });
        return;
      }
      // Show the app as soon as Firebase restores the cached session. The
      // Firestore profile refresh happens in the background instead of
      // holding the splash screen until the network round-trip finishes.
      const fallback = profileFrom(user);
      set({ user, profile: fallback, initializing: false, error: undefined });
      void saveProfile(user)
        .then((profile) => {
          if (active) set({ profile });
        })
        .catch(() => undefined);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  },

  signIn: async (email, password, remember = true) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        .catch(() => undefined);
      const { user } = await signInWithEmailAndPassword(auth, email.trim(), password);
      const profile = await saveProfile(user);
      set({ user, profile, error: undefined });
    } catch (error) {
      set({ error: message(error) });
      throw new Error(message(error));
    }
  },

  signUp: async (name, email, password, remember = true) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        .catch(() => undefined);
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

  signInWithGoogle: async (remember = true) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        .catch(() => undefined);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      // Redirect works reliably inside Electron's localhost renderer; popup
      // windows lose their opener relationship and fail with internal-error.
      await signInWithRedirect(auth, provider);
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
    // Required order: stop audio, clear in-memory/persisted session state,
    // then sign out, and finally reset navigation so the next launch/sign-in
    // starts on a clean stack instead of the previous user's last page.
    try {
      usePlayerStore.getState().stop();
    } catch {
      // audio may not be initialised yet
    }
    try {
      localStorage.removeItem('auralis.player.v1');
    } catch {
      // storage may be unavailable
    }
    try {
      useCloudStore.getState().subscribe(null);
    } catch {
      // no active Firestore session
    }
    if (auth) await signOut(auth);
    useNavStore.getState().reset({ page: 'home' });
    set({ user: null, profile: null, error: undefined });
  },
}));
