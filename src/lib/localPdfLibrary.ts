import {
  isQuestionBankOrTestPdf,
  matchPathToTema,
  type DrivePdfFile,
} from '../utils/driveTopicMatcher';
import { requestPersistentBrowserStorage } from './localStudyBankDb';

// Dedicated Temario-only IndexedDB database (v2) so legacy mixed/test PDFs from v1 never pollute "Ver tema"
const DB_NAME = 'plan_cnp_temario_pdfs_v2';
const DB_VERSION = 1;
const STORE_NAME = 'pdfs';
const META_KEY = 'plan_cnp_temario_folder_name_v2';

interface StoredLocalPdfRecord {
  id: string;
  name: string;
  relativePath: string;
  size: string;
  modifiedTime: string;
  matchedTema: number | null;
  // Store raw ArrayBuffer for full iOS Safari / WebKit / Chrome IndexedDB reliability;
  // keep optional `blob` for backwards compatibility with any previously saved records.
  data?: ArrayBuffer;
  blob?: Blob;
}

// Module-level in-memory cache so switching tabs never flickers or loses PDFs
const memoryPdfCache = new Map<string, StoredLocalPdfRecord>();

function stableLocalId(relativePath: string, size: number): string {
  let hash = 2166136261;
  const input = `${relativePath}|${size}`;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `local_${(hash >>> 0).toString(36)}`;
}

function openPdfDb(): Promise<IDBDatabase> {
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
      reject(req.error || new Error('No se pudo abrir la biblioteca local de PDFs.'));
  });
}

function sortPdfs(list: DrivePdfFile[]): DrivePdfFile[] {
  return [...list].sort((a, b) => {
    if (a.matchedTema !== null && b.matchedTema !== null) return a.matchedTema - b.matchedTema;
    if (a.matchedTema !== null) return -1;
    if (b.matchedTema !== null) return 1;
    return a.name.localeCompare(b.name, 'es');
  });
}

function inferRootFolderName(files: File[]): string {
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const first = rel.split(/[\\/]+/).filter(Boolean)[0];
    if (first) return first;
  }
  return 'TEMARIO EDUPOL';
}

function recordsToDriveFiles(records: StoredLocalPdfRecord[]): DrivePdfFile[] {
  return sortPdfs(
    records
      .filter((r) => !isQuestionBankOrTestPdf(r.name, r.relativePath))
      .map((r) => ({
        id: r.id,
        name: r.name,
        mimeType: 'application/pdf',
        size: r.size,
        modifiedTime: r.modifiedTime,
        matchedTema: r.matchedTema ?? matchPathToTema(r.name, r.relativePath),
        source: 'local' as const,
        relativePath: r.relativePath,
      }))
  );
}

function recordToBlob(record: StoredLocalPdfRecord | undefined): Blob | null {
  if (!record) return null;
  if (record.data instanceof ArrayBuffer && record.data.byteLength > 0) {
    return new Blob([record.data], { type: 'application/pdf' });
  }
  if (record.blob && record.blob.size > 0) {
    return record.blob;
  }
  return null;
}

/**
 * Imports user-selected Temario PDFs (e.g. G:\Mi unidad\TEMARIO EDUPOL),
 * reads each file as an ArrayBuffer BEFORE writing to IndexedDB (crucial for iOS Safari / WebKit),
 * and persists each record individually so one large file never aborts the whole folder.
 */
export async function importLocalPdfFolder(
  fileList: FileList | File[],
  replaceExisting = false,
  fallbackTema?: number | null
): Promise<{
  folderName: string;
  pdfs: DrivePdfFile[];
  skippedBankCount: number;
  skippedNames: string[];
  persistedCount: number;
  storageWarning?: string;
}> {
  const all = Array.from(fileList);
  const allPdfFiles = all.filter(
    (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
  );

  let folderName = inferRootFolderName(allPdfFiles.length > 0 ? allPdfFiles : all);
  if (!replaceExisting && folderName === 'TEMARIO EDUPOL') {
    try {
      folderName = window.localStorage.getItem(META_KEY) || folderName;
    } catch {
      // Ignore
    }
  }

  const skippedNames: string[] = [];
  const pdfFiles: File[] = [];
  for (const f of allPdfFiles) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (isQuestionBankOrTestPdf(f.name, rel)) {
      skippedNames.push(f.name);
      continue;
    }
    pdfFiles.push(f);
  }

  if (pdfFiles.length === 0) {
    const existing = replaceExisting ? [] : (await loadSavedLocalPdfs()).pdfs;
    return {
      folderName,
      pdfs: existing,
      skippedBankCount: skippedNames.length,
      skippedNames,
      persistedCount: 0,
    };
  }

  // Read every File into an ArrayBuffer BEFORE opening IndexedDB transactions
  const records: StoredLocalPdfRecord[] = [];
  const seen = new Set<string>();

  for (const f of pdfFiles) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const id = stableLocalId(rel, f.size);
    if (seen.has(id)) continue;
    seen.add(id);

    let matchedTema = matchPathToTema(f.name, rel);
    if (
      matchedTema === null &&
      pdfFiles.length === 1 &&
      fallbackTema &&
      fallbackTema >= 1 &&
      fallbackTema <= 45
    ) {
      matchedTema = fallbackTema;
    }

    const arrayBuffer = await f.arrayBuffer();
    records.push({
      id,
      name: f.name,
      relativePath: rel,
      size: String(f.size),
      modifiedTime: new Date(f.lastModified || Date.now()).toISOString(),
      matchedTema,
      data: arrayBuffer,
    });
  }

  // Update in-memory cache immediately
  if (replaceExisting) {
    memoryPdfCache.clear();
  }
  for (const rec of records) {
    memoryPdfCache.set(rec.id, rec);
  }

  void requestPersistentBrowserStorage();

  // Persist into IndexedDB one record per transaction so a single quota hiccup never drops earlier files
  let persistedCount = 0;
  let storageWarning: string | undefined;
  let finalRecords: StoredLocalPdfRecord[] = Array.from(memoryPdfCache.values());

  try {
    const db = await openPdfDb();

    if (replaceExisting) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    }

    for (const rec of records) {
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(rec);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
        persistedCount += 1;
      } catch (writeErr) {
        const msg = writeErr instanceof Error ? writeErr.message : '';
        if (msg.toLowerCase().includes('quota')) {
          storageWarning =
            'El navegador alcanzó el límite de almacenamiento offline. Algunos PDFs muy pesados no pudieron guardarse en disco.';
        } else {
          storageWarning =
            'No se pudieron guardar todos los PDFs en el almacenamiento local del navegador.';
        }
      }
    }

    const allStored = await new Promise<StoredLocalPdfRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredLocalPdfRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    if (allStored.length > 0) {
      for (const rec of allStored) {
        memoryPdfCache.set(rec.id, rec);
      }
      finalRecords = Array.from(memoryPdfCache.values());
    }

    try {
      window.localStorage.setItem(META_KEY, folderName);
    } catch {
      // Ignore storage restrictions
    }
  } catch {
    storageWarning =
      'Este navegador restringe IndexedDB en esta ventana. Ábrela instalada en pantalla de inicio o en pestaña normal para guardar PDFs de forma permanente.';
  }

  return {
    folderName,
    pdfs: recordsToDriveFiles(finalRecords),
    skippedBankCount: skippedNames.length,
    skippedNames,
    persistedCount,
    storageWarning,
  };
}

/**
 * Loads all previously imported local TEMARIO EDUPOL PDFs from IndexedDB (merged with memory cache).
 */
export async function loadSavedLocalPdfs(): Promise<{
  folderName: string;
  pdfs: DrivePdfFile[];
}> {
  let folderName = 'TEMARIO EDUPOL';
  try {
    folderName = window.localStorage.getItem(META_KEY) || 'TEMARIO EDUPOL';
  } catch {
    // Ignore
  }

  try {
    const db = await openPdfDb();
    const records = await new Promise<StoredLocalPdfRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredLocalPdfRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    for (const rec of records) {
      memoryPdfCache.set(rec.id, rec);
    }

    return {
      folderName,
      pdfs: recordsToDriveFiles(
        records.length > 0 ? records : Array.from(memoryPdfCache.values())
      ),
    };
  } catch {
    return {
      folderName,
      pdfs: recordsToDriveFiles(Array.from(memoryPdfCache.values())),
    };
  }
}

export async function removeLocalPdfById(fileId: string): Promise<DrivePdfFile[]> {
  memoryPdfCache.delete(fileId);
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(fileId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const remaining = await new Promise<StoredLocalPdfRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredLocalPdfRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return recordsToDriveFiles(remaining);
  } catch {
    return recordsToDriveFiles(Array.from(memoryPdfCache.values()));
  }
}

export async function getLocalPdfBlob(fileId: string): Promise<Blob | null> {
  const cached = memoryPdfCache.get(fileId);
  const cachedBlob = recordToBlob(cached);
  if (cachedBlob) return cachedBlob;

  try {
    const db = await openPdfDb();
    const record = await new Promise<StoredLocalPdfRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(fileId);
      req.onsuccess = () => resolve(req.result as StoredLocalPdfRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record) {
      memoryPdfCache.set(record.id, record);
    }
    return recordToBlob(record);
  } catch {
    return null;
  }
}

export async function clearSavedLocalPdfs(): Promise<void> {
  memoryPdfCache.clear();
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    try {
      window.localStorage.removeItem(META_KEY);
    } catch {
      // Ignore
    }
  } catch {
    // Ignore
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.byteLength)));
  }
  return btoa(binary);
}
