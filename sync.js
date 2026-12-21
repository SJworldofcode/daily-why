// Firebase sign-in and cloud sync. Loaded as a module after app.js is ready.
// Exposes window.dwSync for app.js and fires 'dwsync-ready' when available.
//
// Firestore layout:
//   users/{uid}  profile: { email, name, role: 'user'|'admin', disabled, createdAt }
//                readable by the owner and admins; admins can change role/disabled only.
//   data/{uid}   the app state (health data): readable and writable by the owner only.
// See firestore.rules.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs,
} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import { FIREBASE_CONFIG } from './firebase-config.js';

const configured = FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey && !FIREBASE_CONFIG.apiKey.startsWith('REPLACE');

if (configured) {
  const app = initializeApp(FIREBASE_CONFIG);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const provider = new GoogleAuthProvider();

  // Keeps you signed in across restarts (Firebase default, stated explicitly).
  setPersistence(auth, browserLocalPersistence).catch((e) => console.error('persistence', e));

  async function ensureProfile(user) {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) return snap.data();
    const profile = {
      email: user.email || '',
      name: user.displayName || '',
      role: 'user',
      disabled: false,
      createdAt: new Date().toISOString(),
    };
    await setDoc(ref, profile);
    return profile;
  }

  const api = {
    configured: true,

    // Calls cb({ user, profile }) on sign-in, or cb(null) on sign-out.
    onUser(cb) {
      onAuthStateChanged(auth, async (user) => {
        if (!user) return cb(null);
        try {
          const profile = await ensureProfile(user);
          cb({ user: { uid: user.uid, email: user.email || '' }, profile });
        } catch (e) {
          console.error('profile load failed', e);
          cb({ user: { uid: user.uid, email: user.email || '' }, profile: null, error: e.message });
        }
      });
    },

    signIn() {
      return signInWithPopup(auth, provider);
    },

    signOut() {
      return signOut(auth);
    },

    // Returns the saved app state, or null if this account has none yet.
    async loadState(uid) {
      const snap = await getDoc(doc(db, 'data', uid));
      return snap.exists() ? snap.data().state : null;
    },

    async saveState(uid, state) {
      await setDoc(doc(db, 'data', uid), { state, updatedAt: new Date().toISOString() });
    },

    // Admin only: account list without health data (rules enforce this).
    async listUsers() {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
    },

    // Admin only: change role or disabled flag of another account.
    async setUserFlags(uid, patch) {
      await updateDoc(doc(db, 'users', uid), patch);
    },
  };

  window.dwSync = api;
} else {
  window.dwSync = { configured: false };
}
window.dispatchEvent(new Event('dwsync-ready'));
