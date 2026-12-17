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

/**
 * Last UID reported by onAuthStateChanged. Kept outside the store because
 * signIn()/signInGoogle() update the store's user optimistically before the
 * listener runs; comparing store values would make them look like the same
 * account and skip taste hydration.
 */
let activeUid: string | null = null;
/** Incremented on every auth event so stale async work can detect it is obsolete. */
let tasteRun = 0;
/** Serializes identity switches so rapid auth changes cannot interleave clears. */
let identitySwitchQueue: Promise<unknown> = Promise.resolve();
const TASTE_LOAD_TIMEOUT_MS = 5000;

function switchIdentityQueued(uid: string | null): Promise<boolean> {
  const next = identitySwitchQueue.then(
    () => useAppStore.getState().switchIdentity(uid),
    () => useAppStore.getState().switchIdentity(uid),
  );
  identitySwitchQueue = next.catch(() => undefined);
  return next;
}

function hasTaste(taste: { languages: string[]; artists: unknown[]; onboardingComplete: boolean }): boolean {
  return taste.onboardingComplete || taste.languages.length > 0 || taste.artists.length > 0;
}

/**
 * Loads the account's taste from Firestore and reconciles it with the
 * device-local copy (which is hydrated from the per-UID cache first).
 * Firestore is the cross-device source of truth; a completed local taste is
 * uploaded when the server doc is missing or still incomplete.
 */
async function hydrateTaste(uid: string, run: number): Promise<void> {
  const cloud = useCloudStore.getState();
  const storeTaste = {
    languages: [...(useAppStore.getState().settings.tasteLanguages || [])],
    artists: [...(useAppStore.getState().settings.tasteArtists || [])],
    onboardingComplete: Boolean(useAppStore.getState().settings.onboardingComplete),
  };
  let localTaste = storeTaste;
  // On a cold start init() may still be reading settings from disk. Read them
  // directly too, so local preferences are never missed by that race.
  if (!useAppStore.getState().ready) {
    try {
      const disk = await window.auralis.settings.get();
      const diskTaste = {
        languages: [...(disk.tasteLanguages || [])],
        artists: [...(disk.tasteArtists || [])],
        onboardingComplete: Boolean(disk.onboardingComplete),
      };
      localTaste = {
        languages: storeTaste.languages.length ? storeTaste.languages : diskTaste.languages,
        artists: storeTaste.artists.length ? storeTaste.artists : diskTaste.artists,
        onboardingComplete: storeTaste.onboardingComplete || diskTaste.onboardingComplete,
      };
    } catch {
      // Keep the in-memory copy.
    }
  }
  if (run !== tasteRun || activeUid !== uid) return;

  const reconcile = (server: Awaited<ReturnType<typeof cloud.loadTaste>>): void => {
    if (run !== tasteRun || activeUid !== uid) return;
    const app = useAppStore.getState();
    if (server) {
      const merged = {
        languages: server.languages.length ? server.languages : localTaste.languages,
        artists: server.artists.length ? server.artists : localTaste.artists,
        onboardingComplete: server.onboardingComplete || localTaste.onboardingComplete,
      };
      app.applyCloudTaste(merged);
      const serverMissingData =
        (server.languages.length === 0 && localTaste.languages.length > 0) ||
        (server.artists.length === 0 && localTaste.artists.length > 0) ||
        (!server.onboardingComplete && localTaste.onboardingComplete);
      // Best-effort backfill. Never block the gate on a slow/offline write.
      if (serverMissingData) void cloud.saveTaste(merged).catch(() => undefined);
    } else if (hasTaste(localTaste)) {
      // No Firestore doc (or unreadable server): keep this device's saved
      // preferences visible and publish them for other devices. If the write
      // fails, the cache/disk copy makes the next sign-in retry it.
      app.applyCloudTaste(localTaste);
      void cloud.saveTaste(localTaste).catch(() => undefined);
    }
  };

  const loaded = cloud.loadTaste().catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), TASTE_LOAD_TIMEOUT_MS);
  });
  let outcome: { timedOut: false; taste: Awaited<ReturnType<typeof cloud.loadTaste>> } | { timedOut: true };
  try {
    outcome = await Promise.race([
      loaded.then((taste) => ({ timedOut: false as const, taste })),
      timeout,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (run !== tasteRun || activeUid !== uid) return;

  if (outcome.timedOut) {
    // Open the gate with local/cached state immediately. If a definitive
    // server answer arrives later, reconcile it then — never leave the user
    // stuck on a loading state because Firestore is slow.
    if (hasTaste(localTaste)) useAppStore.getState().applyCloudTaste(localTaste);
    useAppStore.getState().setTasteReady(true);
    void loaded.then((taste) => {
      if (!taste) return;
      if (run !== tasteRun || activeUid !== uid) return;
      reconcile(taste);
    });
    return;
  }

  reconcile(outcome.taste);
  if (run === tasteRun && activeUid === uid) useAppStore.getState().setTasteReady(true);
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
        const previousUid = activeUid;
        const nextUid = next?.uid ?? null;
        const identityChanged = previousUid !== nextUid;
        activeUid = nextUid;
        tasteRun += 1;
        const run = tasteRun;
        if (identityChanged && nextUid) useAppStore.getState().setTasteReady(false);
        set({
          user: next ? profile(next) : null,
          emailVerified: next ? next.emailVerified : false,
          ready: true,
          busy: false,
        });
        void (async () => {
          if (identityChanged) {
            // Stop old listeners before touching the library so a late
            // snapshot from the previous UID can never repopulate it.
            useCloudStore.getState().connect(null);
            const switched = await switchIdentityQueued(nextUid);
            // A newer auth event owns the state if this one was superseded.
            if (run !== tasteRun) return;
            // A cold start with the same stored account keeps its restored
            // queue; a real sign-in/sign-out always stops playback.
            if (switched || previousUid) usePlayerStore.getState().resetForIdentity();
            useCloudStore.getState().connect(nextUid);
            if (nextUid) await hydrateTaste(nextUid, run);
            else useAppStore.getState().setTasteReady(true);
            if (run !== tasteRun) return;
          } else {
            await identitySwitchQueue;
            if (run !== tasteRun) return;
            useCloudStore.getState().connect(nextUid);
            if (nextUid && !useAppStore.getState().tasteReady) await hydrateTaste(nextUid, run);
            if (run !== tasteRun) return;
          }
          if (next) void ensureProfile(next).catch(() => undefined);
        })();
      },
      () => {
        activeUid = null;
        tasteRun += 1;
        useAppStore.getState().setTasteReady(true);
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
          if (get().user?.uid !== credential.user.uid) {
            useAppStore.getState().setTasteReady(false);
          }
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
      if (get().user?.uid !== credential.user.uid) {
        useAppStore.getState().setTasteReady(false);
      }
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
      if (get().user?.uid !== credential.user.uid) {
        useAppStore.getState().setTasteReady(false);
      }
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
    try {
      // onAuthStateChanged clears the local library/taste and swaps identity.
      await signOut(auth);
      set({ user: null, emailVerified: false, busy: false, mode: 'login' });
      toast('Signed out.', 'info');
    } catch (error) {
      useCloudStore.getState().connect(auth.currentUser?.uid ?? null);
      set({ busy: false });
      toast(friendlyError(error), 'error');
    }
  },
}));
