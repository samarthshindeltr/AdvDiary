import { initializeApp, getApps, getApp } from "firebase/app";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import {
  browserLocalPersistence, browserPopupRedirectResolver, browserSessionPersistence,
  getAuth, GoogleAuthProvider, indexedDBLocalPersistence, initializeAuth,
} from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain:
    typeof window !== "undefined" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1"
      ? window.location.hostname
      : process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

const PRODUCTION_PROJECT_ID = "adv-diary-100ff";

export function assertSafeStagingFirebaseConfig(
  config: {
    apiKey?: string;
    authDomain?: string;
    projectId?: string;
    storageBucket?: string;
    messagingSenderId?: string;
    appId?: string;
    measurementId?: string;
  },
  isStagingMode: boolean
): void {
  if (!isStagingMode) return;
  if (
    !config.apiKey ||
    !config.authDomain ||
    !config.projectId ||
    !config.storageBucket ||
    !config.messagingSenderId ||
    !config.appId ||
    !config.measurementId
  ) {
    throw new Error(
      "Staging Firebase initialization blocked: one or more NEXT_PUBLIC_FIREBASE_* variables are missing."
    );
  }
  if (config.projectId === PRODUCTION_PROJECT_ID) {
    throw new Error(
      `Staging Firebase initialization blocked: production project "${PRODUCTION_PROJECT_ID}" cannot be used in staging mode.`
    );
  }
  if (
    config.authDomain.includes(PRODUCTION_PROJECT_ID) ||
    config.storageBucket.includes(PRODUCTION_PROJECT_ID)
  ) {
    throw new Error(
      `Staging Firebase initialization blocked: authDomain/storageBucket references production "${PRODUCTION_PROJECT_ID}".`
    );
  }
  if (
    config.authDomain !== `${config.projectId}.firebaseapp.com` &&
    config.authDomain !== `${config.projectId}.web.app`
  ) {
    throw new Error(
      `Staging Firebase initialization blocked: authDomain "${config.authDomain}" does not match project "${config.projectId}".`
    );
  }
}

assertSafeStagingFirebaseConfig(
  firebaseConfig,
  process.env.NEXT_PUBLIC_STAGING_MODE === "true"
);

// Initialize Firebase App only once
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Initialize Firestore with IndexedDB persistent local cache and multi-tab sync in the browser.
function createFirestore(): Firestore {
  if (typeof window === "undefined") {
    return getFirestore(app);
  }
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
      experimentalAutoDetectLongPolling: true,
    });
  } catch {
    // Reuse existing Firestore instance safely during HMR or repeated module evaluation
    return getFirestore(app);
  }
}

const db = createFirestore();
// Choose one storage order before any tab starts reading the account.
// Keep IndexedDB in the list so existing sign-ins can migrate via Firebase.
const auth = typeof window === "undefined" ? getAuth(app) : initializeAuth(app, {
  persistence: [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
});
const googleProvider = new GoogleAuthProvider();

export { app, db, auth, googleProvider };
