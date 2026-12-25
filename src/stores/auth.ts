import { create } from 'zustand';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getRedirectResult,
  GoogleAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithRedirect,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type AuthCredential,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, firebaseConfigured } from '../lib/firebase';
import { useAppStore } from './app';
import { usePlayerStore } from './player';
import { useCloudStore } from './cloud';
import { useNavStore } from './nav';
import { useUiStore } from './ui';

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
  /** Existing email/password account detected during Google sign-in. */
  pendingGoogleLinkEmail?: string;
  /** Hold Home back until the returning-user welcome is mounted. */
  returningWelcomePending: boolean;
  subscribe: () => () => void;
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  signUp: (name: string, email: string, password: string, remember?: boolean) => Promise<void>;
  signInWithGoogle: (remember?: boolean) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

interface ProfileInfo {
  profile: UserProfile;
  isNewAccount: boolean;
  onboardingCompleted: boolean;
  /** False when Firestore could not be read and local fallback was used. */
  verified: boolean;
}

function localOnboardingFallback(uid: string): boolean {
  const settings = useAppStore.getState().settings;
  return Boolean(
    settings.personalization.onboardingCompleted &&
      settings.personalizationOwnerUid === uid,
  );
}

function shouldShowReturningWelcome(info: ProfileInfo, uid: string): boolean {
  return info.verified ? info.onboardingCompleted : localOnboardingFallback(uid);
}

const GOOGLE_REDIRECT_PENDING_KEY = 'auralis.googleSignInPending';

// Explicit email/password actions own their profile write and celebration so
// the auth-state callback cannot race the display name or show a stale state.
let explicitAuthInFlight = false;
let explicitAuthUid = '';
let pendingGoogleLink: { email: string; credential: AuthCredential } | null = null;

async function linkPendingGoogle(user: User): Promise<boolean> {
  const pending = pendingGoogleLink;
  if (!pending) return false;
  if (
    pending.email &&
    user.email &&
    pending.email.toLowerCase() !== user.email.toLowerCase()
  ) {
    return false;
  }
  try {
    await linkWithCredential(user, pending.credential);
    // Reload so providerData exposes the freshly linked Google photo/name
    // before the profile is written and the welcome overlay renders.
    await user.reload().catch(() => undefined);
    pendingGoogleLink = null;
    return true;
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    if (code === 'auth/provider-already-linked') {
      pendingGoogleLink = null;
      return true;
    }
    if (code === 'auth/credential-already-in-use') {
      pendingGoogleLink = null;
      return false;
    }
    throw error;
  }
}

function handleRedirectError(error: unknown): void {
  const code = (error as { code?: string })?.code || '';
  const customData = (error as { customData?: { email?: string } })?.customData;
  const email =
    typeof customData?.email === 'string'
      ? customData.email
      : typeof (error as { email?: string })?.email === 'string'
        ? (error as { email: string }).email
        : '';
  if (code === 'auth/account-exists-with-different-credential') {
    let credential: AuthCredential | null = null;
    try {
      credential = GoogleAuthProvider.credentialFromError(error as never) || null;
    } catch {
      credential = null;
    }
    if (credential) {
      pendingGoogleLink = { email, credential };
    }
  }
  const text = message(error);
  useAuthStore.setState({
    error: text,
    returningWelcomePending: false,
    pendingGoogleLinkEmail:
      code === 'auth/account-exists-with-different-credential' && email
        ? email
        : undefined,
  });
  useUiStore.getState().toast(text, 'error');
}

function profileFrom(user: User, name?: string): UserProfile {
  const google = user.providerData.find((provider) => provider.providerId === 'google.com');
  return {
    uid: user.uid,
    name:
      name ||
      user.displayName ||
      google?.displayName ||
      user.email?.split('@')[0] ||
      'Auralis listener',
    email: user.email || '',
    photoURL: user.photoURL || google?.photoURL || undefined,
    provider: user.providerData[0]?.providerId || 'password',
    emailVerified: user.emailVerified,
    updatedAt: serverTimestamp(),
  };
}

function cleanProfile(profile: UserProfile): UserProfile {
  // Firestore rejects undefined field values. Photo-less/password accounts
  // otherwise fail the whole profile write with an invalid-data error.
  return Object.fromEntries(
    Object.entries(profile).filter(([, value]) => value !== undefined),
  ) as UserProfile;
}

function hasLegacyPersonalization(data: Record<string, unknown>): boolean {
  return Boolean(
    (Array.isArray(data.preferredLanguages) && data.preferredLanguages.length) ||
      (Array.isArray(data.preferredGenres) && data.preferredGenres.length) ||
      (Array.isArray(data.favoriteArtists) && data.favoriteArtists.length) ||
      data.onboardingComplete === true,
  );
}

/**
 * Creates/refreshes the account document without touching saved preferences.
 * Onboarding completion is stored per account and is the sole authority for
 * whether that user can enter Home; new accounts explicitly start at false.
 */
async function ensureProfile(user: User, explicitName?: string): Promise<ProfileInfo> {
  if (!db) throw new Error('Firestore is not configured.');
  const ref = doc(db, 'users', user.uid);
  let profile = cleanProfile(profileFrom(user, explicitName));

  let snapshot;
  try {
    snapshot = await getDoc(ref);
  } catch {
    // Offline/Firestore unavailable: refresh only profile fields if possible,
    // but never overwrite an existing onboarding flag with an unknown value.
    try {
      await setDoc(ref, profile, { merge: true });
    } catch {
      // The app will fall back to cached/local state when offline.
    }
    return { profile, isNewAccount: false, onboardingCompleted: false, verified: false };
  }

  if (!snapshot.exists()) {
    await setDoc(
      ref,
      {
        ...profile,
        createdAt: serverTimestamp(),
        onboardingCompleted: false,
      },
      { merge: true },
    );
    return { profile, isNewAccount: true, onboardingCompleted: false, verified: true };
  }

  const data = (snapshot.data() || {}) as Record<string, unknown>;
  // Preserve a saved display name when the auth callback only has an email
  // fallback (for example during the same moment an email sign-up sets name).
  if (
    !explicitName &&
    !user.displayName &&
    !profile.photoURL &&
    typeof data.name === 'string' &&
    data.name.trim()
  ) {
    profile = { ...profile, name: data.name };
  }

  let onboardingCompleted = data.onboardingCompleted === true;
  if (data.onboardingCompleted === undefined) {
    if (hasLegacyPersonalization(data)) {
      onboardingCompleted = true;
      try {
        await setDoc(ref, { onboardingCompleted: true }, { merge: true });
      } catch {
        // Legacy preferences are still recognized by the cloud snapshot helper.
      }
    }
  }
  const profileData = cleanProfile({
    ...profile,
    ...(typeof data.createdAt !== 'undefined' ? { createdAt: data.createdAt } : {}),
  });
  await setDoc(ref, profileData, { merge: true });
  return { profile: profileData, isNewAccount: false, onboardingCompleted, verified: true };
}

function fallbackProfileInfo(user: User, name?: string, newAccount = false): ProfileInfo {
  return {
    profile: cleanProfile(profileFrom(user, name)),
    isNewAccount: newAccount,
    onboardingCompleted: newAccount ? false : localOnboardingFallback(user.uid),
    verified: false,
  };
}

async function safeEnsureProfile(
  user: User,
  explicitName?: string,
  newAccount = false,
): Promise<ProfileInfo> {
  try {
    return await ensureProfile(user, explicitName);
  } catch (error) {
    // Firebase auth has already succeeded; a Firestore/profile write failure
    // must keep the authenticated session usable locally instead of leaving
    // auth.currentUser set while the store stays logged out.
    console.warn('[auth] profile sync failed; using local profile', error);
    return fallbackProfileInfo(user, explicitName, newAccount);
  }
}

function message(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  const known: Record<string, string> = {
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/missing-password': 'Enter your password.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/email-already-in-use':
      'An account already exists for this email. Switch to Sign in (or use Forgot password) instead.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/user-not-found': 'No account found for this email.',
    'auth/wrong-password': 'Password is incorrect.',
    'auth/too-many-requests': 'Too many attempts. Please try again later.',
    'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
    'auth/account-exists-with-different-credential':
      'This email already has an email/password account. Sign in with your existing password (or use Forgot password); Auralis will link Google automatically, then Continue with Google will work.',
    'auth/unauthorized-domain':
      'Google sign-in is not authorized for this app domain. Check Firebase Authentication authorized domains.',
    'auth/operation-not-allowed': 'Google sign-in is not enabled in Firebase Authentication.',
    'auth/network-request-failed':
      'Network error during Google sign-in. Check your connection and try again.',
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
  returningWelcomePending: false,

  subscribe: () => {
    if (!auth || !firebaseConfigured) {
      set({ initializing: false });
      return () => undefined;
    }
    let active = true;
    let pendingGoogleRedirect = false;
    try {
      pendingGoogleRedirect = sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
      if (pendingGoogleRedirect) sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    } catch {
      // sessionStorage can be unavailable in unusual sandboxed contexts.
    }
    void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
    void getRedirectResult(auth).catch((error) => {
      if (!active) return;
      handleRedirectError(error);
    });
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      if (!user) {
        explicitAuthUid = '';
        set({ user: null, profile: null, initializing: false, returningWelcomePending: false });
        return;
      }
      const fallback = profileFrom(user);
      // Explicit signIn/signUp own their profile write and celebration. Do not
      // publish the fallback user while they are in flight, otherwise Home can
      // paint for a frame before Welcome Back is mounted.
      if (explicitAuthInFlight) return;
      if (explicitAuthUid === user.uid) {
        if (!get().user || get().user?.uid !== user.uid) {
          set({ user, profile: fallback, initializing: false, error: undefined });
        }
        return;
      }
      // Show the app as soon as Firebase restores the cached session. The
      // Firestore profile refresh happens in the background instead of
      // holding the splash screen until the network round-trip finishes.
      const fromGoogleRedirect = pendingGoogleRedirect;
      pendingGoogleRedirect = false;
      set({
        user,
        profile: fallback,
        initializing: false,
        error: undefined,
        returningWelcomePending: fromGoogleRedirect,
      });
      void ensureProfile(user)
        .then((info) => {
          if (!active || get().user?.uid !== user.uid) return;
          if (fromGoogleRedirect && shouldShowReturningWelcome(info, user.uid)) {
            useUiStore.getState().showWelcome({
              kind: 'returning',
              name: info.profile.name,
              uid: user.uid,
            });
          }
          set({ profile: info.profile, returningWelcomePending: false });
        })
        .catch(() => {
          if (!active || get().user?.uid !== user.uid) return;
          set({ returningWelcomePending: false });
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  },

  signIn: async (email, password, remember = true) => {
    if (!auth) throw new Error('Firebase is not configured.');
    explicitAuthInFlight = true;
    explicitAuthUid = '';
    let signedInUser: User | undefined;
    try {
      set({ error: undefined });
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence).catch(() => undefined);
      const { user } = await signInWithEmailAndPassword(auth, email.trim(), password);
      signedInUser = user;
      let linkedGoogle = false;
      try {
        linkedGoogle = await linkPendingGoogle(user);
      } catch {
        // Never fail an otherwise successful password sign-in because linking
        // the pending Google credential could not complete.
      }
      const info = await safeEnsureProfile(user);
      explicitAuthUid = user.uid;
      if (shouldShowReturningWelcome(info, user.uid)) {
        try {
          useUiStore.getState().showWelcome({
            kind: 'returning',
            name: info.profile.name,
            uid: user.uid,
          });
        } catch {
          // Welcome is cosmetic; the signed-in state is what matters.
        }
      }
      set({
        user,
        profile: info.profile,
        initializing: false,
        error: undefined,
        returningWelcomePending: false,
        ...(linkedGoogle ? { pendingGoogleLinkEmail: undefined } : {}),
      });
      if (linkedGoogle) {
        useUiStore
          .getState()
          .toast('Google account linked. You can use Continue with Google next time.', 'success');
      }
    } catch (error) {
      // If Firebase created the session but a later step failed, publish the
      // authenticated user so auth.currentUser and the UI cannot diverge.
      const currentUser = auth.currentUser || signedInUser;
      if (currentUser) {
        explicitAuthUid = currentUser.uid;
        const fallback = fallbackProfileInfo(currentUser);
        set({
          user: currentUser,
          profile: fallback.profile,
          initializing: false,
          error: undefined,
          returningWelcomePending: false,
        });
        return;
      }
      explicitAuthUid = '';
      set({ error: message(error) });
      throw new Error(message(error));
    } finally {
      explicitAuthInFlight = false;
    }
  },

  signUp: async (name, email, password, remember = true) => {
    if (!auth) throw new Error('Firebase is not configured.');
    explicitAuthInFlight = true;
    explicitAuthUid = '';
    let signedInUser: User | undefined;
    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        .catch(() => undefined);
      const { user } = await createUserWithEmailAndPassword(auth, email.trim(), password);
      signedInUser = user;
      const displayName = name.trim();
      if (displayName && displayName !== user.displayName) {
        await updateProfile(user, { displayName }).catch(() => undefined);
      }
      const info = await safeEnsureProfile(
        { ...user, displayName: displayName || user.displayName },
        displayName,
        true,
      );
      explicitAuthUid = user.uid;
      set({
        user: { ...user, displayName: displayName || user.displayName },
        profile: info.profile,
        initializing: false,
        error: undefined,
        returningWelcomePending: false,
      });
    } catch (error) {
      const currentUser = auth.currentUser || signedInUser;
      if (currentUser) {
        explicitAuthUid = currentUser.uid;
        const fallback = fallbackProfileInfo(currentUser, name.trim(), true);
        set({
          user: { ...currentUser, displayName: name.trim() || currentUser.displayName },
          profile: fallback.profile,
          initializing: false,
          error: undefined,
          returningWelcomePending: false,
        });
        return;
      }
      explicitAuthUid = '';
      set({ error: message(error) });
      throw new Error(message(error));
    } finally {
      explicitAuthInFlight = false;
    }
  },

  signInWithGoogle: async (remember = true) => {
    if (!auth) throw new Error('Firebase is not configured.');
    try {
      set({ error: undefined });
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        .catch(() => undefined);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
      } catch {
        // Redirect still works; returning-user welcome confirmation just won't
        // be available if sessionStorage is unavailable.
      }
      // Redirect works reliably inside Electron's localhost renderer; popup
      // windows lose their opener relationship and fail with internal-error.
      await signInWithRedirect(auth, provider);
    } catch (error) {
      try {
        sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
      } catch {}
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
    try {
      useUiStore.getState().clearWelcome();
    } catch {
      // UI store may not be ready
    }
    if (auth) await signOut(auth);
    pendingGoogleLink = null;
    useNavStore.getState().reset({ page: 'home' });
    set({
      user: null,
      profile: null,
      error: undefined,
      pendingGoogleLinkEmail: undefined,
      returningWelcomePending: false,
    });
  },
}));
