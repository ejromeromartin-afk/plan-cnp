/**
 * Durable IndexedDB storage for full PDF annotations (vector strokes + base64 inserted images).
 *
 * Guarantees:
 * - Zero 5 MB localStorage quota errors (IndexedDB holds hundreds of MBs locally).
 * - Per-docId serialized write queue so rapid overlapping stylus strokes NEVER overwrite newer data out of order.
 * - Rolling non-empty backup store (`annotations_backup`) so the last non-empty snapshot of every PDF
 *   is always preserved separately as a safety net against unexpected browser crashes or corruption.
 * - Hard transaction timeouts so a stalled browser storage lock can never freeze the app.
 */

const DB_NAME = 'plan_cnp_pdf_annotations_idb_v1';
const DB_VERSION = 2;
const STORE_NAME = 'annotations';
const BACKUP_STORE_NAME = 'annotations_backup';
const IDB_TX_TIMEOUT_MS = 5000;

export interface StoredPdfAnnotationRecord {
  docId: string;
  pagesJson: string;
  updatedAtMs: number;
  dirty: boolean;
  strokeCount?: number;
  imageCount?: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
const docWriteQueue = new Map<string, Promise<boolean>>();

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
      if (!db.objectStoreNames.contains(BACKUP_STORE_NAME)) {
        db.createObjectStore(BACKUP_STORE_NAME, { keyPath: 'docId' });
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

function normalizeRecord(
  docId: string,
  res: Partial<StoredPdfAnnotationRecord> | undefined
): StoredPdfAnnotationRecord | null {
  if (!res || typeof res.pagesJson !== 'string') {
    return null;
  }
  return {
    docId,
    pagesJson: res.pagesJson,
    updatedAtMs: typeof res.updatedAtMs === 'number' && Number.isFinite(res.updatedAtMs) ? res.updatedAtMs : 0,
    dirty: Boolean(res.dirty),
    strokeCount: typeof res.strokeCount === 'number' ? res.strokeCount : undefined,
    imageCount: typeof res.imageCount === 'number' ? res.imageCount : undefined,
  };
}

function readFromStore(
  storeName: string,
  docId: string
): Promise<StoredPdfAnnotationRecord | null> {
  return openPdfAnnotationsDb()
    .then(
      (db) =>
        new Promise<StoredPdfAnnotationRecord | null>((resolve, reject) => {
          if (!db.objectStoreNames.contains(storeName)) {
            resolve(null);
            return;
          }
          let settled = false;
          const timer =
            typeof setTimeout === 'function'
              ? setTimeout(() => {
                  if (!settled) {
                    settled = true;
                    resolve(null);
                  }
                }, IDB_TX_TIMEOUT_MS)
              : null;

          const finish = (val: StoredPdfAnnotationRecord | null, err?: unknown) => {
            if (settled) return;
            settled = true;
            if (timer !== null) clearTimeout(timer);
            if (err) reject(err);
            else resolve(val);
          };

          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).get(docId);
          req.onsuccess = () => {
            finish(normalizeRecord(docId, req.result as Partial<StoredPdfAnnotationRecord> | undefined));
          };
          req.onerror = () => finish(null, req.error);
          tx.onabort = () => finish(null, tx.error);
        })
    )
    .catch(() => null);
}

export async function loadPdfAnnotationFromIdb(
  docId: string
): Promise<StoredPdfAnnotationRecord | null> {
  // Wait for any queued write on this docId so reads always see the latest committed state
  const pending = docWriteQueue.get(docId);
  if (pending) {
    try {
      await pending;
    } catch {
      // Proceed to read anyway
    }
  }
  return readFromStore(STORE_NAME, docId);
}

export async function loadPdfAnnotationBackupFromIdb(
  docId: string
): Promise<StoredPdfAnnotationRecord | null> {
  return readFromStore(BACKUP_STORE_NAME, docId);
}

export interface SavePdfAnnotationIdbOptions {
  updatedAtMs?: number;
  strokeCount?: number;
  imageCount?: number;
  /** When true (default when strokes or images > 0), also updates the rolling non-empty safety backup */
  updateBackupIfNonEmpty?: boolean;
}

export function savePdfAnnotationToIdb(
  docId: string,
  pagesJson: string,
  dirty: boolean,
  options?: SavePdfAnnotationIdbOptions
): Promise<boolean> {
  const prev = docWriteQueue.get(docId) ?? Promise.resolve(true);

  const task = prev
    .catch(() => true)
    .then(async (): Promise<boolean> => {
      try {
        const db = await openPdfAnnotationsDb();
        const updatedAtMs =
          typeof options?.updatedAtMs === 'number' && Number.isFinite(options.updatedAtMs)
            ? options.updatedAtMs
            : Date.now();
        const strokeCount = options?.strokeCount;
        const imageCount = options?.imageCount;
        const hasMarks =
          (typeof strokeCount === 'number' && strokeCount > 0) ||
          (typeof imageCount === 'number' && imageCount > 0) ||
          (strokeCount === undefined && imageCount === undefined && pagesJson.length > 20);
        const shouldWriteBackup =
          options?.updateBackupIfNonEmpty !== false &&
          hasMarks &&
          db.objectStoreNames.contains(BACKUP_STORE_NAME);

        const storeNames = shouldWriteBackup ? [STORE_NAME, BACKUP_STORE_NAME] : [STORE_NAME];

        return await new Promise<boolean>((resolve, reject) => {
          let settled = false;
          const timer =
            typeof setTimeout === 'function'
              ? setTimeout(() => {
                  if (!settled) {
                    settled = true;
                    resolve(false);
                  }
                }, IDB_TX_TIMEOUT_MS)
              : null;

          const finish = (ok: boolean, err?: unknown) => {
            if (settled) return;
            settled = true;
            if (timer !== null) clearTimeout(timer);
            if (err) reject(err);
            else resolve(ok);
          };

          const tx = db.transaction(storeNames, 'readwrite');
          const record: StoredPdfAnnotationRecord = {
            docId,
            pagesJson,
            updatedAtMs,
            dirty,
            strokeCount,
            imageCount,
          };
          tx.objectStore(STORE_NAME).put(record);
          if (shouldWriteBackup) {
            tx.objectStore(BACKUP_STORE_NAME).put(record);
          }
          tx.oncomplete = () => finish(true);
          tx.onerror = () => finish(false, tx.error);
          tx.onabort = () => finish(false, tx.error);
        });
      } catch {
        return false;
      }
    });

  docWriteQueue.set(docId, task);
  void task.finally(() => {
    if (docWriteQueue.get(docId) === task) {
      docWriteQueue.delete(docId);
    }
  });

  return task;
}
