import type { StudyQuestion } from '../types/study';
import { isValidStudyQuestionV2 } from '../utils/studyQuestionV2';

const LEGACY_DB_NAME = 'plan_cnp_study_bank_v1';
const LEGACY_DELETED_IDS_KEY = 'plan_cnp_deleted_custom_q_ids_v1';

const DB_NAME = 'plan_cnp_study_bank_v2';
const DB_VERSION = 1;
const QUESTIONS_STORE = 'custom_questions';
const DELETED_IDS_KEY = 'plan_cnp_deleted_custom_q_ids_v2';

// In-memory mirror so switching tabs or restricted iframe modes never lose imported questions
let memoryQuestionsCache: StudyQuestion[] | null = null;

function openBankDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUESTIONS_STORE)) {
        db.createObjectStore(QUESTIONS_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('No se pudo abrir el banco local.'));
  });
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
      const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
      tx.objectStore(QUESTIONS_STORE).clear();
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

export async function saveCustomQuestionsToIdb(questions: StudyQuestion[]): Promise<boolean> {
  const valid = questions.filter((q) => isValidStudyQuestionV2(q));
  memoryQuestionsCache = valid;
  void requestPersistentBrowserStorage();

  try {
    const db = await openBankDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
      const store = tx.objectStore(QUESTIONS_STORE);
      store.clear();
      for (const q of valid) {
        store.put(q);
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
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
      const store = tx.objectStore(QUESTIONS_STORE);
      for (const q of valid) {
        store.put(q);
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

export async function deleteCustomQuestionFromIdb(questionId: string): Promise<boolean> {
  recordDeletedCustomQuestionId(questionId);
  if (memoryQuestionsCache) {
    memoryQuestionsCache = memoryQuestionsCache.filter((q) => q.id !== questionId);
  }
  try {
    const db = await openBankDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUESTIONS_STORE, 'readwrite');
      tx.objectStore(QUESTIONS_STORE).delete(questionId);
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
