import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { browserLocalPersistence, getAuth, setPersistence, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

/**
 * Firebase Web SDK configuration.
 *
 * These values are PUBLIC (they identify the Firebase project, they are not
 * secrets). They are read from Vite environment variables so the same bundle
 * works in the Electron desktop app and in the Android WebView shell.
 *
 * Note: `google-services.json` is only used by the *native* Android Firebase
 * SDK. The React UI in this project is a web bundle, so it uses this config
 * object instead. See docs/FIREBASE_SETUP.md.
 */
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId,
);

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let firestore: Firestore | null = null;

if (isFirebaseConfigured) {
  firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
  firebaseAuth = getAuth(firebaseApp);
  firestore = getFirestore(firebaseApp);
  // Keep the user signed in after the window/app is closed. Firebase stores
  // this in IndexedDB/localStorage for the current origin.
  void setPersistence(firebaseAuth, browserLocalPersistence).catch(() => undefined);
}

export const firebase = firebaseApp;
export const auth = firebaseAuth;
export const db = firestore;
