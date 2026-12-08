import { initializeApp, onLog } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  buildFirestoreUpgradeConsoleUrl,
  computeNextPacificMidnightMs,
  formatFriendlyFirestoreError,
  isFirestoreQuotaSdkLogMessage,
  type FriendlyFirestoreError,
} from '../utils/cloudSyncPolicy';

export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

const app = initializeApp(firebaseConfig);
const firestoreDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function createFirestoreInstance(): { instance: Firestore; offlineEnabled: boolean } {
  const embedded = isEmbeddedIframe();
  const baseSettings: FirestoreSettings = {
    // Auto-detect long-polling avoids 10s backend stalls on healthy connections while still falling back behind proxies/iframes.
    experimentalAutoDetectLongPolling: true,
    localCache: embedded
      ? memoryLocalCache()
      : persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  };

  try {
    const instance = firestoreDatabaseId
      ? initializeFirestore(app, baseSettings, firestoreDatabaseId)
      : initializeFirestore(app, baseSettings);
    return { instance, offlineEnabled: !embedded };
  } catch {
    try {
      const fallbackSettings: FirestoreSettings = {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      };
      const instance = firestoreDatabaseId
        ? initializeFirestore(app, fallbackSettings, firestoreDatabaseId)
        : initializeFirestore(app, fallbackSettings);
      return { instance, offlineEnabled: false };
    } catch {
      const instance = firestoreDatabaseId
        ? getFirestore(app, firestoreDatabaseId)
        : getFirestore(app);
      return { instance, offlineEnabled: false };
    }
  }
}

const firestoreInit = createFirestoreInstance();
export const db = firestoreInit.instance;
export const isFirestoreOfflineEnabled = firestoreInit.offlineEnabled;
export const auth = getAuth(app);

// Keep sessions alive across Safari iOS, iPadOS, and Android tablet reloads without locking storage
if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback gracefully in Safari Private Browsing / restricted webviews
  });
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope(DRIVE_READONLY_SCOPE);

// Strictly in-memory OAuth access token cache (never persisted to localStorage/sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveTokenExpiresAt = 0;
let isSigningIn = false;
const DRIVE_TOKEN_TTL_MS = 50 * 60 * 1000;
const tokenListeners = new Set<(token: string | null) => void>();

function notifyTokenListeners(token: string | null) {
  tokenListeners.forEach((cb) => {
    try {
      cb(token);
    } catch {
      // Ignore subscriber errors
    }
  });
}

function setCachedDriveToken(token: string | null) {
  cachedDriveAccessToken = token;
  cachedDriveTokenExpiresAt = token ? Date.now() + DRIVE_TOKEN_TTL_MS : 0;
  notifyTokenListeners(token);
}

// Complete pending Google redirect sign-in on iOS Safari / tablet browsers if popup fallback triggered
if (typeof window !== 'undefined') {
  void getRedirectResult(auth)
    .then((result) => {
      if (!result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken || null;
      if (token) {
        setCachedDriveToken(token);
      }
    })
    .catch(() => {
      // Ignore redirect checks when no redirect flow occurred
    });
}

onAuthStateChanged(auth, (user) => {
  if (!user && !isSigningIn) {
    setCachedDriveToken(null);
  }
});

export function getDriveAccessToken(): string | null {
  if (cachedDriveAccessToken && cachedDriveTokenExpiresAt > 0 && Date.now() >= cachedDriveTokenExpiresAt) {
    return null;
  }
  return cachedDriveAccessToken;
}

export function isDriveTokenFresh(): boolean {
  return Boolean(getDriveAccessToken());
}

export function invalidateDriveAccessToken(): void {
  setCachedDriveToken(null);
}

export function subscribeDriveAccessToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const raw = error instanceof Error ? error.message : String(error || '');
  const combined = `${code} ${raw}`.toLowerCase();

  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Se cerró la ventana de Google antes de terminar el permiso. Si aparece el aviso «Google no ha verificado esta aplicación», pulsa «Configuración avanzada» → «Ir a la app» y acepta el permiso de Drive. Si estás en vista previa o móvil con popups bloqueados, abre la app en pestaña directa o carga tu carpeta «G:\\Mi unidad\\TEMARIO EDUPOL» directamente sin popup desde Estudio.';
  }
  if (combined.includes('auth/popup-blocked')) {
    return 'El navegador bloqueó la ventana emergente de Google. En Safari iOS o tablet, permite popups o reintenta para usar inicio de sesión por redirección.';
  }
  if (combined.includes('auth/cancelled-popup-request')) {
    return 'Ya había una ventana de inicio de sesión abierta. Ciérrala e inténtalo de nuevo una sola vez.';
  }
  if (combined.includes('auth/unauthorized-domain')) {
    return 'Este dominio temporal no autorizó el popup de Google. Abre la app desde la URL principal o carga la carpeta «G:\\Mi unidad\\TEMARIO EDUPOL» directamente en Estudio.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Sin conexión para conectar con Google. Puedes seguir usando la app y los PDFs locales sin internet.';
  }
  return raw || 'No se pudo completar la conexión con Google.';
}

export async function signInWithGoogleWithDrive(
  forceConsent = false
): Promise<{ user: User; accessToken: string | null }> {
  if (isSigningIn) {
    throw new Error('auth/cancelled-popup-request');
  }
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_READONLY_SCOPE);

  const customParams: Record<string, string> = {};
  if (auth.currentUser?.email) {
    customParams.login_hint = auth.currentUser.email;
  }
  if (forceConsent) {
    customParams.prompt = 'consent';
  }
  if (Object.keys(customParams).length > 0) {
    provider.setCustomParameters(customParams);
  }

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const token = credential?.accessToken || null;
    if (token) {
      setCachedDriveToken(token);
    }
    return { user: result.user, accessToken: token };
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (
      !isEmbeddedIframe() &&
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, provider);
      throw new Error('Redirigiendo a Google para completar el inicio de sesión...');
    }
    throw error;
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleAndClearToken(): Promise<void> {
  setCachedDriveToken(null);
  await signOut(auth);
}

export const FIREBASE_SHARED_INFO = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firestoreDatabaseId || '(default)',
};

export const FIRESTORE_UPGRADE_URL = buildFirestoreUpgradeConsoleUrl(
  firebaseConfig.projectId,
  firestoreDatabaseId || '(default)'
);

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

export interface FirestoreSyncAlert extends FriendlyFirestoreError {
  operationType: OperationType;
  timestamp: number;
}

const syncAlertListeners = new Set<(alert: FirestoreSyncAlert | null) => void>();

// Global circuit-breaker: when Firestore hits daily free-tier quota (resource-exhausted),
// pause background auto-writes AND disable Firestore network until next midnight Pacific Time
// (persisted across reloads, cleared on explicit manual Sync) so Firestore's internal WriteStream
// never loops in "Using maximum backoff delay" while localStorage/IndexedDB stays 100% functional.
const QUOTA_PAUSE_STORAGE_KEY = 'plan_cnp_firestore_quota_paused_until_v1';
let firestoreQuotaPausedUntil = (() => {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(QUOTA_PAUSE_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > Date.now() ? parsed : 0;
  } catch {
    return 0;
  }
})();
let lastQuotaConsoleLogAt = 0;
let lastOfflineConsoleLogAt = 0;
let firestoreNetworkDisabledForQuota = false;
const quotaPauseListeners = new Set<() => void>();

export function isFirestoreQuotaPaused(): boolean {
  return firestoreQuotaPausedUntil > Date.now();
}

export function pauseFirestoreWritesForQuota(durationMs?: number): void {
  const targetUntil =
    typeof durationMs === 'number' && durationMs > 0
      ? Date.now() + durationMs
      : computeNextPacificMidnightMs();
  firestoreQuotaPausedUntil = Math.max(firestoreQuotaPausedUntil, targetUntil);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(QUOTA_PAUSE_STORAGE_KEY, String(firestoreQuotaPausedUntil));
    } catch {
      // Ignore storage errors
    }
  }
  if (!firestoreNetworkDisabledForQuota) {
    firestoreNetworkDisabledForQuota = true;
    void disableNetwork(db).catch(() => {
      // Ignore network toggle errors
    });
  }
  quotaPauseListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // Ignore listener errors
    }
  });
}

export async function clearFirestoreQuotaPause(): Promise<void> {
  firestoreQuotaPausedUntil = 0;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  if (firestoreNetworkDisabledForQuota) {
    firestoreNetworkDisabledForQuota = false;
    try {
      await enableNetwork(db);
    } catch {
      // Ignore network toggle errors
    }
  }
}

/**
 * Races an in-flight Firestore write promise against the global quota circuit-breaker so
 * disabling the Firestore network on a WriteStream resource-exhausted error settles callers
 * immediately instead of hanging until reconnect.
 */
export function raceWithFirestoreQuotaPause<T>(promise: Promise<T>): Promise<T> {
  if (isFirestoreQuotaPaused()) {
    return Promise.reject(
      new Error('FirebaseError: [code=resource-exhausted]: Quota limit exceeded.')
    );
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onQuotaPaused = () => {
      if (settled) return;
      settled = true;
      quotaPauseListeners.delete(onQuotaPaused);
      reject(new Error('FirebaseError: [code=resource-exhausted]: Quota limit exceeded.'));
    };
    quotaPauseListeners.add(onQuotaPaused);
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        quotaPauseListeners.delete(onQuotaPaused);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        quotaPauseListeners.delete(onQuotaPaused);
        reject(err);
      }
    );
  });
}

// If daily quota was already exhausted earlier today, keep Firestore offline on reload
// so cached pending mutations cannot trigger immediate WriteStream backoff storms.
if (typeof window !== 'undefined' && isFirestoreQuotaPaused()) {
  firestoreNetworkDisabledForQuota = true;
  void disableNetwork(db).catch(() => {
    // Ignore network toggle errors
  });
}

// Observe @firebase/firestore internal stream logs: the SDK treats resource-exhausted on the
// WriteStream as retryable and loops with maximum backoff without rejecting write promises.
// Catching it here halts the WriteStream immediately on the very first quota error.
if (typeof window !== 'undefined') {
  onLog(
    ({ message, type }) => {
      if (!type.toLowerCase().includes('firestore')) return;
      if (!isFirestoreQuotaSdkLogMessage(message)) return;
      const wasAlreadyPaused = isFirestoreQuotaPaused();
      pauseFirestoreWritesForQuota();
      if (!wasAlreadyPaused) {
        const friendly = formatFriendlyFirestoreError({
          error: new Error(message),
          operation: 'write',
          path: null,
          hasUser: Boolean(auth.currentUser),
          emailVerified: auth.currentUser?.emailVerified ?? null,
        });
        const alert: FirestoreSyncAlert = {
          ...friendly,
          operationType: OperationType.WRITE,
          timestamp: Date.now(),
        };
        syncAlertListeners.forEach((cb) => {
          try {
            cb(alert);
          } catch {
            // Ignore subscriber errors
          }
        });
      }
    },
    { level: 'warn' }
  );
}

export function subscribeFirestoreSyncErrors(
  listener: (alert: FirestoreSyncAlert | null) => void
): () => void {
  syncAlertListeners.add(listener);
  return () => {
    syncAlertListeners.delete(listener);
  };
}

export function clearFirestoreSyncError(): void {
  syncAlertListeners.forEach((cb) => {
    try {
      cb(null);
    } catch {
      // Ignore subscriber errors
    }
  });
}

function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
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
}

/**
 * Logs structured FirestoreErrorInfo JSON AND surfaces a clear Spanish alert
 * to the UI instead of failing silently in background listeners or async writes.
 */
export function reportFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreSyncAlert {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);

  const isWrite =
    operationType === OperationType.CREATE ||
    operationType === OperationType.UPDATE ||
    operationType === OperationType.DELETE ||
    operationType === OperationType.WRITE;

  const baseFriendly = formatFriendlyFirestoreError({
    error,
    operation: isWrite ? 'write' : 'read',
    path,
    hasUser: Boolean(auth.currentUser),
    emailVerified: auth.currentUser?.emailVerified ?? null,
  });

  // If Firestore network was intentionally paused due to daily quota exhaustion,
  // treat consequent client-offline errors as quota pauses rather than fatal errors.
  const friendly =
    baseFriendly.category === 'offline' && isFirestoreQuotaPaused()
      ? formatFriendlyFirestoreError({
          error: new Error('FirebaseError: [code=resource-exhausted]: Quota limit exceeded.'),
          operation: isWrite ? 'write' : 'read',
          path,
          hasUser: Boolean(auth.currentUser),
          emailVerified: auth.currentUser?.emailVerified ?? null,
        })
      : baseFriendly;

  if (friendly.category === 'quota') {
    pauseFirestoreWritesForQuota();
    const now = Date.now();
    if (now - lastQuotaConsoleLogAt > 60_000) {
      lastQuotaConsoleLogAt = now;
      console.warn('Firestore Quota Paused: ', JSON.stringify(errInfo));
    }
  } else if (friendly.category === 'offline') {
    const now = Date.now();
    if (now - lastOfflineConsoleLogAt > 30_000) {
      lastOfflineConsoleLogAt = now;
      console.warn('Firestore Offline: ', JSON.stringify(errInfo));
    }
  } else {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  }

  const alert: FirestoreSyncAlert = {
    ...friendly,
    operationType,
    timestamp: Date.now(),
  };

  syncAlertListeners.forEach((cb) => {
    try {
      cb(alert);
    } catch {
      // Ignore subscriber errors
    }
  });

  return alert;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  reportFirestoreError(error, operationType, path);
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (isFirestoreQuotaPaused()) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  const attempt = async () => getDocFromServer(doc(db, 'test', 'connection'));
  try {
    await attempt();
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    // Permission denied means we DID reach Cloud Firestore server cleanly
    if (msg.includes('permission') || msg.includes('missing or insufficient')) {
      return true;
    }
    if (msg.includes('the client is offline') || msg.includes('failed to get document')) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return false;
      }
      try {
        await attempt();
        return true;
      } catch (retryError) {
        const retryMsg =
          retryError instanceof Error ? retryError.message.toLowerCase() : String(retryError).toLowerCase();
        if (retryMsg.includes('permission') || retryMsg.includes('missing or insufficient')) {
          return true;
        }
        return false;
      }
    }
    return true;
  }
}
