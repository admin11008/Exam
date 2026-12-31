import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

// Firebase Web API configs are public client identifiers (protected by Firestore Rules
// and HTTP Referrer restrictions in Google Cloud Console). Prefer VITE_ env vars when set.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyA1RP7QKzANuGMKQy8Cnjlu8IhXOJO0QCk',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'exam-sni-app.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'exam-sni-app',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'exam-sni-app.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1086969376458',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:1086969376458:web:d44638765ac325a0f0ce33',
};

export const firebaseApp = initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);

let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(firebaseApp, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch {
  dbInstance = getFirestore(firebaseApp);
}
export const firestore = dbInstance;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
