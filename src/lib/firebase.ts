import { initializeApp, getApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  sendEmailVerification,
  updateProfile,
  GoogleAuthProvider,
  type Auth,
  type User,
} from 'firebase/auth';
import { doc, getDoc, getFirestore, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { nativeBridge } from '../android/store';

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  databaseURL?: string;
}

export interface AuralisUser {
  uid: string;
  name: string;
  email: string;
  verified: boolean;
  photoUrl?: string;
  dateOfBirth?: string;
  gender?: string;
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

/** The Web SDK config is derived at runtime from the app's google-services.json. */
export function readFirebaseConfig(): FirebaseConfig | null {
  try {
    const raw = nativeBridge()?.firebaseConfig?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FirebaseConfig;
    return parsed.apiKey && parsed.projectId ? parsed : null;
  } catch {
    return null;
  }
}

export function getFirebase(): { auth: Auth; db: Firestore } {
  if (auth && db) return { auth, db };
  const config = readFirebaseConfig();
  if (!config) {
    throw new Error('Firebase is not configured. Put google-services.json in android/app and rebuild.');
  }
  app = getApps().length ? getApp() : initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);
  void setPersistence(auth, browserLocalPersistence).catch(() => {});
  return { auth, db };
}

export function isFirebaseConfigured(): boolean {
  return Boolean(readFirebaseConfig());
}

function mapUser(user: User | null): AuralisUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    name: user.displayName || user.email?.split('@')[0] || 'Listener',
    email: user.email || '',
    verified: user.emailVerified || user.providerData.some((provider) => provider.providerId === 'google.com'),
  };
}

/** Create/refresh the public profile in the Firestore "users" collection. */
export async function ensureUserDoc(user: User, name?: string): Promise<void> {
  const { db: firestore } = getFirebase();
  const ref = doc(firestore, 'users', user.uid);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    const data = existing.data();
    if (name && data?.name !== name) await setDoc(ref, { ...data, name }, { merge: true });
    return;
  }
  await setDoc(ref, {
    uid: user.uid,
    name: name || user.displayName || user.email?.split('@')[0] || 'Listener',
    email: user.email || '',
    createdAt: serverTimestamp(),
  });
}

export async function signUpWithEmail(name: string, email: string, password: string): Promise<AuralisUser> {
  const { auth: firebaseAuth } = getFirebase();
  const credential = await createUserWithEmailAndPassword(firebaseAuth, email, password);
  await updateProfile(credential.user, { displayName: name.trim() });
  await ensureUserDoc(credential.user, name.trim());
  await sendEmailVerification(credential.user);
  return mapUser(credential.user)!;
}

export async function signInWithEmail(email: string, password: string): Promise<AuralisUser> {
  const { auth: firebaseAuth } = getFirebase();
  const credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
  await ensureUserDoc(credential.user);
  return mapUser(credential.user)!;
}

/** Opens a Google sign-in popup; WebViews that block popups fall back to redirect. */
export async function signInWithGoogle(): Promise<AuralisUser | null> {
  const { auth: firebaseAuth } = getFirebase();
  const provider = new GoogleAuthProvider();
  try {
    const credential = await signInWithPopup(firebaseAuth, provider);
    await ensureUserDoc(credential.user);
    return mapUser(credential.user);
  } catch (error: any) {
    const code = String(error?.code || '');
    if (code.includes('popup-blocked') || code.includes('popup-closed-by-user') || code.includes('unsupported')) {
      await signInWithRedirect(firebaseAuth, provider);
      return null;
    }
    throw error;
  }
}

let googleTokenHandler: ((token: string) => void) | null = null;

/**
 * Android-only: open the phone's native Google account picker, then exchange
 * the returned ID token for a Firebase credential. Returns null when the
 * bridge is unavailable so callers can fall back to the web flow.
 */
export async function signInWithGoogleNative(): Promise<AuralisUser | null> {
  const bridge = nativeBridge();
  if (!bridge?.googleSignIn) return null;
  (window as unknown as { __auralisGoogleToken?: (token: string) => void }).__auralisGoogleToken = (token) => {
    const handler = googleTokenHandler;
    googleTokenHandler = null;
    handler?.(token || '');
  };
  return new Promise<AuralisUser>((resolve, reject) => {
    googleTokenHandler = async (token) => {
      if (!token) {
        reject(new Error('Google sign-in was cancelled.'));
        return;
      }
      try {
        const credential = await signInWithCredential(
          getFirebase().auth,
          GoogleAuthProvider.credential(token),
        );
        await ensureUserDoc(credential.user);
        resolve(mapUser(credential.user)!);
      } catch (error) {
        reject(error);
      }
    };
    try {
      bridge.googleSignIn();
    } catch (error) {
      googleTokenHandler = null;
      reject(error);
    }
  });
}

/** Resolve a Google redirect after the WebView returns to the app. */
export async function resumeRedirect(): Promise<AuralisUser | null> {
  const { auth: firebaseAuth } = getFirebase();
  const result = await getRedirectResult(firebaseAuth);
  if (!result?.user) return null;
  await ensureUserDoc(result.user);
  return mapUser(result.user);
}

export async function sendReset(email: string): Promise<void> {
  const { auth: firebaseAuth } = getFirebase();
  await sendPasswordResetEmail(firebaseAuth, email);
}

export async function signOutFirebase(): Promise<void> {
  const { auth: firebaseAuth } = getFirebase();
  await signOut(firebaseAuth);
}

/** Re-read the Firebase user so a verification click can be detected. */
export async function refreshUser(): Promise<AuralisUser | null> {
  const { auth: firebaseAuth } = getFirebase();
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  await user.reload();
  await ensureUserDoc(user);
  return mapUser(firebaseAuth.currentUser);
}

/** Re-read the Firestore profile (name/photo/DOB/gender) for the signed-in user. */
export async function loadProfile(): Promise<AuralisUser | null> {
  const { auth: firebaseAuth, db } = getFirebase();
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  const snapshot = await getDoc(doc(db, 'users', user.uid));
  const data = snapshot.data() || {};
  return {
    uid: user.uid,
    name: typeof data.name === 'string' ? data.name : user.displayName || user.email?.split('@')[0] || 'Listener',
    email: user.email || '',
    verified: user.emailVerified || user.providerData.some((provider) => provider.providerId === 'google.com'),
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
    dateOfBirth: typeof data.dateOfBirth === 'string' ? data.dateOfBirth : undefined,
    gender: typeof data.gender === 'string' ? data.gender : undefined,
  };
}

export async function saveProfile(profile: {
  name: string;
  photoUrl?: string;
  dateOfBirth?: string;
  gender?: string;
}): Promise<void> {
  const { auth: firebaseAuth } = getFirebase();
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error('Sign in to edit your profile.');
  await setDoc(
    doc(getFirebase().db, 'users', user.uid),
    {
      name: profile.name,
      photoUrl: profile.photoUrl || '',
      dateOfBirth: profile.dateOfBirth || '',
      gender: profile.gender || '',
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  if (profile.name !== user.displayName) await updateProfile(user, { displayName: profile.name });
}

export async function syncCurrentUserDoc(): Promise<void> {
  const { auth: firebaseAuth } = getFirebase();
  if (firebaseAuth.currentUser) await ensureUserDoc(firebaseAuth.currentUser);
}

export async function resendVerification(): Promise<void> {
  const { auth: firebaseAuth } = getFirebase();
  if (firebaseAuth.currentUser) await sendEmailVerification(firebaseAuth.currentUser);
}

export function watchAuth(callback: (user: AuralisUser | null) => void): () => void {
  const { auth: firebaseAuth } = getFirebase();
  return onAuthStateChanged(firebaseAuth, (user) => callback(mapUser(user)));
}
