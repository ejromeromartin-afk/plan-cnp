import type { StudyQuestion } from '../types/study';
import type { DriveBankSyncMeta } from '../utils/driveAppsScriptBank';
import { isValidStudyQuestionV2 } from '../utils/studyQuestionV2';
import {
  sanitizeCustomCoverStamp,
  type StoredCustomCoverPdf,
} from '../utils/customCoverPdf';

const LEGACY_DB_NAME = 'plan_cnp_study_bank_v1';
const LEGACY_DELETED_IDS_KEY = 'plan_cnp_deleted_custom_q_ids_v1';

const DB_NAME = 'plan_cnp_study_bank_v2';
const DB_VERSION = 3;
const QUESTIONS_STORE = 'custom_questions';
const META_STORE = 'bank_meta';
const EXCLUDED_IDS_STORE = 'excludedQuestionIds';
const DRIVE_META_KEY = 'drive_apps_script_meta';
const CUSTOM_COVER_PDF_KEY = 'custom_simulacro_cover_pdf_v1';
const DELETED_IDS_KEY = 'plan_cnp_deleted_custom_q_ids_v2';

// In-memory mirror so switching tabs or restricted iframe modes never lose imported questions
let memoryQuestionsCache: StudyQuestion[] | null = null;
let memoryDriveMetaCache: DriveBankSyncMeta | null = null;
let memoryExcludedIdsCache: Set<string> | null = null;
let memoryCustomCoverCache: StoredCustomCoverPdf | null | undefined = undefined;

function openBankDb(timeoutMs = 3500): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible.'));
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error('Tiempo de espera agotado abriendo el banco local.')));
    }, timeoutMs);

    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUESTIONS_STORE)) {
        db.createObjectStore(QUESTIONS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(EXCLUDED_IDS_STORE)) {
        db.createObjectStore(EXCLUDED_IDS_STORE, { keyPath: 'id' });
      }
    };
    req.onblocked = () => {
      finish(() => reject(new Error('El banco local está bloqueado por otra pestaña.')));
    };
    req.onsuccess = () => {
      if (settled) {
        try {
          req.result.close();
        } catch {
          // Ignore close error
        }
        return;
      }
      finish(() => resolve(req.result));
    };
    req.onerror = () =>
      finish(() => reject(req.error || new Error('No se pudo abrir el banco local.')));
  });
}

export async function loadDriveBankMetaFromIdb(): Promise<DriveBankSyncMeta | null> {
  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(META_STORE)) {
      db.close();
      return memoryDriveMetaCache;
    }
    const row = await new Promise<{ key: string; value: DriveBankSyncMeta } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).get(DRIVE_META_KEY);
        req.onsuccess = () =>
          resolve(req.result as { key: string; value: DriveBankSyncMeta } | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();
    if (row && row.value) {
      memoryDriveMetaCache = row.value;
      return row.value;
    }
    return memoryDriveMetaCache;
  } catch {
    return memoryDriveMetaCache;
  }
}

export async function saveDriveBankMetaToIdb(meta: DriveBankSyncMeta | null): Promise<boolean> {
  memoryDriveMetaCache = meta;
  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(META_STORE)) {
      db.close();
      return false;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      const store = tx.objectStore(META_STORE);
      if (meta === null) {
        store.delete(DRIVE_META_KEY);
      } else {
        store.put({ key: DRIVE_META_KEY, value: meta });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function wipeLegacyStudyBankIdb(): Promise<void> {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(LEGACY_DELETED_IDS_KEY);
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof indexedDB !== 'undefined') {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(LEGACY_DB_NAME);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  } catch {
    // Ignore
  }
}

export async function clearAllCustomQuestionsFromIdb(): Promise<boolean> {
  memoryQuestionsCache = [];
  memoryDriveMetaCache = null;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(DELETED_IDS_KEY);
      window.localStorage.removeItem(LEGACY_DELETED_IDS_KEY);
    }
  } catch {
    // Ignore
  }
  await wipeLegacyStudyBankIdb();

  try {
    const db = await openBankDb();
    await new Promise<void>((resolve, reject) => {
      const storeNames = db.objectStoreNames.contains(META_STORE)
        ? [QUESTIONS_STORE, META_STORE]
        : [QUESTIONS_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(QUESTIONS_STORE).clear();
      if (db.objectStoreNames.contains(META_STORE)) {
        tx.objectStore(META_STORE).delete(DRIVE_META_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function requestPersistentBrowserStorage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported browsers
  }
}

export function loadDeletedCustomQuestionIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DELETED_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore
  }
  return new Set();
}

export function recordDeletedCustomQuestionId(questionId: string): void {
  try {
    const current = loadDeletedCustomQuestionIds();
    current.add(questionId);
    const trimmed = Array.from(current).slice(-1000);
    window.localStorage.setItem(DELETED_IDS_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore
  }
}

export async function loadCustomQuestionsFromIdb(): Promise<StudyQuestion[]> {
  try {
    const db = await openBankDb();
    const rows = await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction(QUESTIONS_STORE, 'readonly');
      const req = tx.objectStore(QUESTIONS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as unknown[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const sorted = rows
      .filter((q): q is StudyQuestion => isValidStudyQuestionV2(q))
      .sort((a, b) => (b.ts || 0) - (a.ts || 0));
    memoryQuestionsCache = sorted;
    return sorted;
  } catch {
    return memoryQuestionsCache ? [...memoryQuestionsCache] : [];
  }
}

function awaitIdbTransaction(
  tx: IDBTransaction,
  db: IDBDatabase,
  timeoutMs = 3500
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // Ignore close error
      }
      fn();
    };
    const timer = setTimeout(() => {
      try {
        tx.abort();
      } catch {
        // Ignore abort error
      }
      finish(() => reject(new Error('Tiempo de espera agotado guardando en el banco local.')));
    }, timeoutMs);

    tx.oncomplete = () => finish(() => resolve());
    tx.onerror = () => finish(() => reject(tx.error || new Error('Error en transacción IndexedDB.')));
    tx.onabort = () => finish(() => reject(tx.error || new Error('Transacción IndexedDB cancelada.')));
  });
}

export async function saveCustomQuestionsToIdb(questions: StudyQuestion[]): Promise<boolean> {
  const valid = questions.filter((q) => isValidStudyQuestionV2(q));
  memoryQuestionsCache = valid;
  void requestPersistentBrowserStorage();

  try {
    const db = await openBankDb();
    const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
    const store = tx.objectStore(QUESTIONS_STORE);
    store.clear();
    for (const q of valid) {
      store.put(q);
    }
    await awaitIdbTransaction(tx, db, 6000);
    return true;
  } catch {
    return false;
  }
}

export async function upsertCustomQuestionsInIdb(questions: StudyQuestion[]): Promise<boolean> {
  const valid = questions.filter((q) => isValidStudyQuestionV2(q));
  if (valid.length === 0) return true;
  if (memoryQuestionsCache) {
    const byId = new Map(memoryQuestionsCache.map((q) => [q.id, q]));
    for (const q of valid) byId.set(q.id, q);
    memoryQuestionsCache = Array.from(byId.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  } else {
    memoryQuestionsCache = valid;
  }
  void requestPersistentBrowserStorage();

  try {
    const db = await openBankDb();
    const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
    const store = tx.objectStore(QUESTIONS_STORE);
    for (const q of valid) {
      store.put(q);
    }
    await awaitIdbTransaction(tx, db, 3500);
    return true;
  } catch {
    return false;
  }
}

/**
 * Incrementally applies a batch of updated/inserted questions and deleted IDs
 * in a single small readwrite transaction (avoids clearing & rewriting 10k+ rows).
 */
export async function applyCustomQuestionsDeltaInIdb(
  updates: StudyQuestion[],
  deleteIds: string[]
): Promise<boolean> {
  const valid = updates.filter((q) => isValidStudyQuestionV2(q));
  const cleanDeleteIds = deleteIds.filter((id) => typeof id === 'string' && id.length > 0);
  if (valid.length === 0 && cleanDeleteIds.length === 0) return true;

  if (memoryQuestionsCache) {
    const deleteSet = new Set(cleanDeleteIds);
    const byId = new Map<string, StudyQuestion>();
    for (const q of memoryQuestionsCache) {
      if (!deleteSet.has(q.id)) byId.set(q.id, q);
    }
    for (const q of valid) {
      if (!deleteSet.has(q.id)) byId.set(q.id, q);
    }
    memoryQuestionsCache = Array.from(byId.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }
  void requestPersistentBrowserStorage();

  try {
    const db = await openBankDb();
    const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
    const store = tx.objectStore(QUESTIONS_STORE);
    for (const id of cleanDeleteIds) {
      store.delete(id);
    }
    for (const q of valid) {
      store.put(q);
    }
    await awaitIdbTransaction(tx, db, 3500);
    return true;
  } catch {
    return false;
  }
}

export async function deleteCustomQuestionFromIdb(questionId: string): Promise<boolean> {
  recordDeletedCustomQuestionId(questionId);
  if (memoryQuestionsCache) {
    memoryQuestionsCache = memoryQuestionsCache.filter((q) => q.id !== questionId);
  }
  try {
    const db = await openBankDb();
    const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
    tx.objectStore(QUESTIONS_STORE).delete(questionId);
    await awaitIdbTransaction(tx, db, 3000);
    return true;
  } catch {
    return false;
  }
}

export async function loadExcludedQuestionIdsFromIdb(): Promise<Set<string>> {
  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(EXCLUDED_IDS_STORE)) {
      db.close();
      return memoryExcludedIdsCache ? new Set(memoryExcludedIdsCache) : new Set();
    }
    const rows = await new Promise<Array<{ id?: string; excludedAt?: number }>>(
      (resolve, reject) => {
        const tx = db.transaction(EXCLUDED_IDS_STORE, 'readonly');
        const req = tx.objectStore(EXCLUDED_IDS_STORE).getAll();
        req.onsuccess = () =>
          resolve((req.result as Array<{ id?: string; excludedAt?: number }>) || []);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();
    const out = new Set<string>();
    for (const row of rows) {
      if (row && typeof row.id === 'string' && row.id.trim().length > 0) {
        out.add(row.id.trim());
      }
    }
    memoryExcludedIdsCache = new Set(out);
    return out;
  } catch {
    return memoryExcludedIdsCache ? new Set(memoryExcludedIdsCache) : new Set();
  }
}

export async function addExcludedQuestionIdToIdb(questionId: string): Promise<boolean> {
  const cleanId = questionId.trim();
  if (!cleanId) return false;
  if (!memoryExcludedIdsCache) {
    memoryExcludedIdsCache = new Set();
  }
  memoryExcludedIdsCache.add(cleanId);
  void requestPersistentBrowserStorage();

  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(EXCLUDED_IDS_STORE)) {
      db.close();
      return false;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(EXCLUDED_IDS_STORE, 'readwrite');
      tx.objectStore(EXCLUDED_IDS_STORE).put({ id: cleanId, excludedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function removeExcludedQuestionIdFromIdb(questionId: string): Promise<boolean> {
  const cleanId = questionId.trim();
  if (!cleanId) return false;
  if (memoryExcludedIdsCache) {
    memoryExcludedIdsCache.delete(cleanId);
  }

  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(EXCLUDED_IDS_STORE)) {
      db.close();
      return false;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(EXCLUDED_IDS_STORE, 'readwrite');
      tx.objectStore(EXCLUDED_IDS_STORE).delete(cleanId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function clearExcludedQuestionIdsFromIdb(): Promise<boolean> {
  memoryExcludedIdsCache = new Set();
  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(EXCLUDED_IDS_STORE)) {
      db.close();
      return false;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(EXCLUDED_IDS_STORE, 'readwrite');
      tx.objectStore(EXCLUDED_IDS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

function normalizeStoredCoverBytes(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array && raw.byteLength > 0) {
    return new Uint8Array(raw);
  }
  if (raw instanceof ArrayBuffer && raw.byteLength > 0) {
    return new Uint8Array(raw);
  }
  if (ArrayBuffer.isView(raw) && raw.byteLength > 0) {
    return new Uint8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  }
  return null;
}

export async function loadCustomCoverPdfFromIdb(): Promise<StoredCustomCoverPdf | null> {
  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(META_STORE)) {
      db.close();
      return memoryCustomCoverCache ?? null;
    }
    const row = await new Promise<{ key: string; value?: Partial<StoredCustomCoverPdf> } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).get(CUSTOM_COVER_PDF_KEY);
        req.onsuccess = () =>
          resolve(req.result as { key: string; value?: Partial<StoredCustomCoverPdf> } | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();
    const raw = row?.value;
    const bytes = normalizeStoredCoverBytes(raw?.bytes);
    if (!raw || !bytes) {
      memoryCustomCoverCache = null;
      return null;
    }
    const normalized: StoredCustomCoverPdf = {
      fileName: typeof raw.fileName === 'string' && raw.fileName.trim() ? raw.fileName.trim() : 'portada.pdf',
      bytes,
      sizeBytes: typeof raw.sizeBytes === 'number' && raw.sizeBytes > 0 ? raw.sizeBytes : bytes.byteLength,
      pageWidth: typeof raw.pageWidth === 'number' && raw.pageWidth > 0 ? raw.pageWidth : 595.28,
      pageHeight: typeof raw.pageHeight === 'number' && raw.pageHeight > 0 ? raw.pageHeight : 841.89,
      uploadedAt: typeof raw.uploadedAt === 'string' && raw.uploadedAt ? raw.uploadedAt : new Date().toISOString(),
      stamp: sanitizeCustomCoverStamp(raw.stamp),
    };
    memoryCustomCoverCache = normalized;
    return normalized;
  } catch {
    return memoryCustomCoverCache ?? null;
  }
}

export async function saveCustomCoverPdfToIdb(cover: StoredCustomCoverPdf | null): Promise<boolean> {
  memoryCustomCoverCache = cover
    ? {
        ...cover,
        bytes: new Uint8Array(cover.bytes),
        stamp: sanitizeCustomCoverStamp(cover.stamp),
      }
    : null;
  if (cover) {
    void requestPersistentBrowserStorage();
  }
  try {
    const db = await openBankDb();
    if (!db.objectStoreNames.contains(META_STORE)) {
      db.close();
      return false;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      const store = tx.objectStore(META_STORE);
      if (memoryCustomCoverCache) {
        store.put({ key: CUSTOM_COVER_PDF_KEY, value: memoryCustomCoverCache });
      } else {
        store.delete(CUSTOM_COVER_PDF_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}


