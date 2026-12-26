import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyA1RP7QKzANuGMKQy8Cnjlu8IhXOJO0QCk',
  authDomain: 'exam-sni-app.firebaseapp.com',
  projectId: 'exam-sni-app',
  storageBucket: 'exam-sni-app.firebasestorage.app',
  messagingSenderId: '1086969376458',
  appId: '1:1086969376458:web:d44638765ac325a0f0ce33',
};

export const firebaseApp = initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);
export const firestore = getFirestore(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
