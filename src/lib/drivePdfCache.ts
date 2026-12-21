import { fetchDrivePdfBytes } from './googleDrive';
import type { DrivePdfFile } from '../utils/driveTopicMatcher';
import {
  MAX_PRECACHE_PDF_BYTES,
  selectDrivePdfsToPrecache,
  type CachedDrivePdfMeta,
} from '../utils/driveAutoSync';

const DRIVE_PDF_CACHE_DB_NAME = 'plan_cnp_drive_pdf_cache_v1';
const DRIVE_PDF_CACHE_DB_VERSION = 1;
const DRIVE_PDF_STORE = 'pdfs';

export interface CachedDrivePdfRecord extends CachedDrivePdfMeta {
  data: ArrayBuffer;
}

function openDrivePdfCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB no disponible en este navegador'));
      return;
    }
    const req = window.indexedDB.open(DRIVE_PDF_CACHE_DB_NAME, DRIVE_PDF_CACHE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRIVE_PDF_STORE)) {
        db.createObjectStore(DRIVE_PDF_STORE, { keyPath: 'fileId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('No se pudo abrir caché local de Drive'));
  });
}

function toCleanArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Loads a cached Google Drive PDF record (metadata + binary ArrayBuffer) from IndexedDB.
 * Returns `null` if not cached or if IndexedDB is unavailable.
 */
export async function getCachedDrivePdfRecord(
  fileId: string
): Promise<CachedDrivePdfRecord | null> {
  if (!fileId) return null;
  try {
    const db = await openDrivePdfCacheDb();
    return await new Promise<CachedDrivePdfRecord | null>((resolve) => {
      const tx = db.transaction(DRIVE_PDF_STORE, 'readonly');
      const req = tx.objectStore(DRIVE_PDF_STORE).get(fileId);
      req.onsuccess = () => {
        const rec = req.result as CachedDrivePdfRecord | undefined;
        if (!rec || !(rec.data instanceof ArrayBuffer) || rec.data.byteLength === 0) {
          resolve(null);
          return;
        }
        resolve(rec);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Returns cached PDF bytes as a fresh `Uint8Array` ready for PDF.js, or `null` if not cached.
 */
export async function getCachedDrivePdfBytes(fileId: string): Promise<{
  bytes: Uint8Array;
  meta: CachedDrivePdfMeta;
} | null> {
  const rec = await getCachedDrivePdfRecord(fileId);
  if (!rec) return null;
  const { data, ...meta } = rec;
  return {
    bytes: new Uint8Array(data.slice(0)),
    meta,
  };
}

/**
 * Saves downloaded Google Drive PDF bytes into IndexedDB for instant offline / 1-tap opening.
 * Returns `false` if browser storage quota was exceeded (never throws fatal errors).
 */
export async function saveCachedDrivePdfBytes(
  file: Pick<DrivePdfFile, 'id' | 'name' | 'modifiedTime' | 'size' | 'matchedTema'>,
  bytes: Uint8Array
): Promise<boolean> {
  if (!file.id || !bytes || bytes.byteLength === 0) return false;
  if (bytes.byteLength > MAX_PRECACHE_PDF_BYTES) return false;

  try {
    const db = await openDrivePdfCacheDb();
    const record: CachedDrivePdfRecord = {
      fileId: file.id,
      name: file.name,
      modifiedTime: file.modifiedTime ?? null,
      size: file.size ?? String(bytes.byteLength),
      matchedTema: typeof file.matchedTema === 'number' ? file.matchedTema : null,
      cachedAt: Date.now(),
      byteLength: bytes.byteLength,
      data: toCleanArrayBuffer(bytes),
    };

    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(DRIVE_PDF_STORE, 'readwrite');
      tx.objectStore(DRIVE_PDF_STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  }
}

/**
 * Lists lightweight metadata for all cached Google Drive PDFs without retaining ArrayBuffers in memory.
 */
export async function listCachedDrivePdfMeta(): Promise<Record<string, CachedDrivePdfMeta>> {
  try {
    const db = await openDrivePdfCacheDb();
    return await new Promise<Record<string, CachedDrivePdfMeta>>((resolve) => {
      const result: Record<string, CachedDrivePdfMeta> = {};
      const tx = db.transaction(DRIVE_PDF_STORE, 'readonly');
      const req = tx.objectStore(DRIVE_PDF_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(result);
          return;
        }
        const rec = cursor.value as Partial<CachedDrivePdfRecord> | undefined;
        if (rec && typeof rec.fileId === 'string' && typeof rec.byteLength === 'number' && rec.byteLength > 0) {
          result[rec.fileId] = {
            fileId: rec.fileId,
            name: typeof rec.name === 'string' ? rec.name : 'Tema.pdf',
            modifiedTime: typeof rec.modifiedTime === 'string' ? rec.modifiedTime : null,
            size: typeof rec.size === 'string' ? rec.size : null,
            matchedTema: typeof rec.matchedTema === 'number' ? rec.matchedTema : null,
            cachedAt: typeof rec.cachedAt === 'number' ? rec.cachedAt : 0,
            byteLength: rec.byteLength,
          };
        }
        cursor.continue();
      };
      req.onerror = () => resolve(result);
    });
  } catch {
    return {};
  }
}

/**
 * Removes cached entries that are no longer present in the linked Google Drive Temario folder.
 */
export async function pruneCachedDrivePdfs(validFileIds: ReadonlySet<string>): Promise<void> {
  if (validFileIds.size === 0) return;
  try {
    const db = await openDrivePdfCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(DRIVE_PDF_STORE, 'readwrite');
      const store = tx.objectStore(DRIVE_PDF_STORE);
      const req = store.openKeyCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const key = String(cursor.key);
        if (!validFileIds.has(key)) {
          store.delete(cursor.key);
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB cleanup errors
  }
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Gently pre-caches uncached or updated Google Drive Temario PDFs one at a time in the background
 * so tapping any topic in Estudio opens immediately without network delay or Drive reconnect prompts.
 */
export async function precacheDrivePdfsInBackground(params: {
  files: readonly DrivePdfFile[];
  accessToken: string;
  priorityTemas?: readonly number[];
  signal?: AbortSignal;
  onFileCached?: (meta: CachedDrivePdfMeta) => void;
  onAuthExpired?: () => void;
}): Promise<{ cachedCount: number; skippedCount: number }> {
  if (!params.accessToken || params.files.length === 0) {
    return { cachedCount: 0, skippedCount: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { cachedCount: 0, skippedCount: 0 };
  }

  const cachedMetaMap = await listCachedDrivePdfMeta();
  if (params.signal?.aborted) {
    return { cachedCount: 0, skippedCount: 0 };
  }

  const queue = selectDrivePdfsToPrecache({
    files: params.files,
    cachedMetaMap,
    priorityTemas: params.priorityTemas,
  });

  if (queue.length === 0) {
    return { cachedCount: 0, skippedCount: 0 };
  }

  let cachedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < queue.length; i += 1) {
    if (params.signal?.aborted) break;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) break;

    const file = queue[i];
    try {
      const bytes = await fetchDrivePdfBytes(file.id, params.accessToken);
      if (params.signal?.aborted) break;

      const saved = await saveCachedDrivePdfBytes(file, bytes);
      if (!saved) {
        // Storage quota hit or oversized file: stop gracefully without disturbing the user
        skippedCount += 1;
        if (bytes.byteLength <= MAX_PRECACHE_PDF_BYTES) {
          break;
        }
        continue;
      }

      cachedCount += 1;
      params.onFileCached?.({
        fileId: file.id,
        name: file.name,
        modifiedTime: file.modifiedTime ?? null,
        size: file.size ?? String(bytes.byteLength),
        matchedTema: typeof file.matchedTema === 'number' ? file.matchedTema : null,
        cachedAt: Date.now(),
        byteLength: bytes.byteLength,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'AUTH_EXPIRED') {
        params.onAuthExpired?.();
        break;
      }
      skippedCount += 1;
    }

    // Gentle pacing between downloads so scrolling, typing, and quizzes stay silky smooth
    if (i < queue.length - 1) {
      await waitMs(350, params.signal);
    }
  }

  return { cachedCount, skippedCount };
}
