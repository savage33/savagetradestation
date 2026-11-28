import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut as fbSignOut, type User } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Enable Firestore persistent offline IndexedDB cache across multiple tabs
export const db = initializeFirestore(
  app,
  {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  },
  firebaseConfig.firestoreDatabaseId
);

export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connection verification required by Firebase Integration guidelines
export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogle() {
  const result = await signInWithPopup(auth, googleProvider);
  if (result.user) {
    await ensureUserProfile(result.user);
  }
  return result.user;
}

export async function signOutUser() {
  await fbSignOut(auth);
}

const VALID_ID = /^[a-zA-Z0-9_\-]+$/;
function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  return VALID_ID.test(cleaned) && cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

export async function ensureUserProfile(user: User) {
  const uid = sanitizeId(user.uid);
  const userRef = doc(db, 'users', uid);
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: (user.displayName || 'Trader').slice(0, 120),
        email: (user.email || '').slice(0, 200),
        language: 'tr',
        theme: 'dark',
        batterySaver: false,
        compactLayout: false,
        upColor: '#10B981',
        downColor: '#EF4444',
        showGrid: true,
        notifyBrowser: true,
        notifySound: true,
        twoFactorEnabled: false,
        e2eeEnabled: false,
        totalTrades: 0,
        winRate: 0,
        netPnl: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: Record<string, unknown> | null) => void
) {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}`;
  return onSnapshot(
    doc(db, 'users', safeUid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function updateUserProfileFields(
  uid: string,
  fields: Record<string, unknown>
) {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}`;
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      ...fields,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function upsertUserSubdoc(
  uid: string,
  subcollection: 'workspaces' | 'scripts' | 'alerts' | 'trades' | 'vault' | 'achievements',
  docId: string,
  payload: Record<string, unknown>
) {
  const safeUid = sanitizeId(uid);
  const safeDocId = sanitizeId(docId);
  const path = `users/${safeUid}/${subcollection}/${safeDocId}`;
  const docRef = doc(db, 'users', safeUid, subcollection, safeDocId);

  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      const updatePayload = { ...payload };
      delete updatePayload.ownerId;
      delete updatePayload.createdAt;
      await updateDoc(docRef, {
        ...updatePayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await ensureUserProfile(auth.currentUser!);
      await setDoc(docRef, {
        ...payload,
        ownerId: safeUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserSubdoc(
  uid: string,
  subcollection: 'workspaces' | 'scripts' | 'alerts' | 'trades' | 'vault' | 'achievements',
  docId: string
) {
  const safeUid = sanitizeId(uid);
  const safeDocId = sanitizeId(docId);
  const path = `users/${safeUid}/${subcollection}/${safeDocId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, subcollection, safeDocId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserSubcollection(
  uid: string,
  subcollection: 'workspaces' | 'scripts' | 'alerts' | 'trades' | 'vault' | 'achievements',
  onData: (items: Array<Record<string, unknown> & { id: string }>) => void
) {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}/${subcollection}`;
  const q = query(collection(db, 'users', safeUid, subcollection), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const rows = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      }));
      onData(rows);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}
