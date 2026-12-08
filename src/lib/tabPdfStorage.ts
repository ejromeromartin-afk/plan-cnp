import { requestPersistentBrowserStorage } from './localStudyBankDb';

export type TabPdfSlot = 'horarios' | 'entreno' | 'nutricion' | 'estudio';

export interface StoredTabPdf {
  id: TabPdfSlot;
  name: string;
  size: number;
  uploadedAt: string;
  blob: Blob;
}

interface StoredTabPdfRecord {
  id: TabPdfSlot;
  name: string;
  size: number;
  uploadedAt: string;
  data?: ArrayBuffer;
  blob?: Blob;
}

const DB_NAME = 'plan_cnp_tab_pdfs_v1';
const DB_VERSION = 1;
const STORE_NAME = 'tab_pdfs';

const memoryCache = new Map<TabPdfSlot, StoredTabPdf>();

function openTabPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible en este navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('No se pudo abrir el almacenamiento local de PDFs.'));
  });
}

function recordToStoredTabPdf(rec: StoredTabPdfRecord | undefined): StoredTabPdf | null {
  if (!rec) return null;
  let blob: Blob | null = null;
  if (rec.data instanceof ArrayBuffer && rec.data.byteLength > 0) {
    blob = new Blob([rec.data], { type: 'application/pdf' });
  } else if (rec.blob && rec.blob.size > 0) {
    blob = rec.blob;
  }
  if (!blob) return null;
  return {
    id: rec.id,
    name: rec.name,
    size: rec.size,
    uploadedAt: rec.uploadedAt,
    blob,
  };
}

/**
 * Persists a tab's uploaded PDF in IndexedDB using an ArrayBuffer read BEFORE the IDB
 * transaction so it survives reloads reliably on desktop Chrome, iPadOS Safari, and iOS PWA.
 */
export async function saveTabPdf(slot: TabPdfSlot, file: File): Promise<StoredTabPdf> {
  const arrayBuffer = await file.arrayBuffer();
  const uploadedAt = new Date().toISOString();
  const name = file.name || `${slot}.pdf`;
  const size = file.size || arrayBuffer.byteLength;

  const stored: StoredTabPdf = {
    id: slot,
    name,
    size,
    uploadedAt,
    blob: new Blob([arrayBuffer], { type: 'application/pdf' }),
  };

  memoryCache.set(slot, stored);
  void requestPersistentBrowserStorage();

  const record: StoredTabPdfRecord = {
    id: slot,
    name,
    size,
    uploadedAt,
    data: arrayBuffer,
  };

  try {
    const db = await openTabPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Keep in-memory copy if IndexedDB is restricted in private mode
  }

  return stored;
}

export async function loadTabPdf(slot: TabPdfSlot): Promise<StoredTabPdf | null> {
  const cached = memoryCache.get(slot);
  if (cached) return cached;

  try {
    const db = await openTabPdfDb();
    const rec = await new Promise<StoredTabPdfRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slot);
      req.onsuccess = () => resolve(req.result as StoredTabPdfRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const parsed = recordToStoredTabPdf(rec);
    if (parsed) memoryCache.set(slot, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function clearTabPdf(slot: TabPdfSlot): Promise<void> {
  memoryCache.delete(slot);
  try {
    const db = await openTabPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}
