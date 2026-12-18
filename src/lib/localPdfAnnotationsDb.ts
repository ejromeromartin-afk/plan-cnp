/**
 * IndexedDB storage for full PDF annotations (vector strokes + base64 inserted images).
 * Keeping full payloads (especially base64 diagrams/esquemas) in IndexedDB prevents
 * localStorage 5 MB quota errors AND keeps Cloud Firestore writes tiny (strokes-only <= 64 KiB).
 */

const DB_NAME = 'plan_cnp_pdf_annotations_idb_v1';
const DB_VERSION = 1;
const STORE_NAME = 'annotations';

export interface StoredPdfAnnotationRecord {
  docId: string;
  pagesJson: string;
  updatedAtMs: number;
  dirty: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openPdfAnnotationsDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB no disponible'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'docId' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('No se pudo abrir IndexedDB de anotaciones PDF'));
    };
  });

  return dbPromise;
}

export async function loadPdfAnnotationFromIdb(
  docId: string
): Promise<StoredPdfAnnotationRecord | null> {
  try {
    const db = await openPdfAnnotationsDb();
    return await new Promise<StoredPdfAnnotationRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(docId);
      req.onsuccess = () => {
        const res = req.result as Partial<StoredPdfAnnotationRecord> | undefined;
        if (!res || typeof res.pagesJson !== 'string') {
          resolve(null);
          return;
        }
        resolve({
          docId,
          pagesJson: res.pagesJson,
          updatedAtMs: typeof res.updatedAtMs === 'number' ? res.updatedAtMs : 0,
          dirty: Boolean(res.dirty),
        });
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function savePdfAnnotationToIdb(
  docId: string,
  pagesJson: string,
  dirty: boolean
): Promise<boolean> {
  try {
    const db = await openPdfAnnotationsDb();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: StoredPdfAnnotationRecord = {
        docId,
        pagesJson,
        updatedAtMs: Date.now(),
        dirty,
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}
