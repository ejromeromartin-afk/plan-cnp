import {
  isQuestionBankOrTestPdf,
  matchFilenameToTema,
  type DrivePdfFile,
} from '../utils/driveTopicMatcher';
import {
  sortDriveBrowserItems,
  type DriveBrowserItem,
} from '../utils/driveBankPicker';

export type { DriveBrowserItem };

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';
export const ALL_DRIVE_PDFS_ID = '__ALL_DRIVE_PDFS__';

export interface DriveFolderOption {
  id: string;
  name: string;
  targetId: string;
  inMyDriveRoot: boolean;
  source?: 'my_drive' | 'shared';
}

interface RawDriveItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

interface DriveListResponse {
  files?: RawDriveItem[];
  nextPageToken?: string;
  error?: {
    message?: string;
    code?: number;
    errors?: Array<{ reason?: string; message?: string }>;
  };
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function driveFetchJson(url: string, accessToken: string): Promise<DriveListResponse> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as DriveListResponse;
  if (!res.ok) {
    const reason = data.error?.errors?.[0]?.reason || '';
    if (
      res.status === 401 ||
      reason === 'insufficientPermissions' ||
      reason === 'authError' ||
      reason === 'invalidCredentials'
    ) {
      throw new Error('AUTH_EXPIRED');
    }
    if (reason === 'accessNotConfigured') {
      const urlMatch = (data.error?.message || '').match(/https:\/\/console\.[^\s)]+/i);
      const enableUrl =
        urlMatch?.[0] ||
        'https://console.cloud.google.com/apis/library/drive.googleapis.com';
      throw new Error(`DRIVE_API_DISABLED|${enableUrl}`);
    }
    if (res.status === 404 || reason === 'notFound') {
      throw new Error('FOLDER_NOT_FOUND');
    }
    if (res.status === 403) {
      throw new Error(
        data.error?.message ||
          'Google Drive denegó el acceso (403). Pulsa «Reconectar» y acepta el permiso de lectura de Google Drive.'
      );
    }
    throw new Error(data.error?.message || `Error Google Drive (${res.status})`);
  }
  return data;
}

async function listItemsByQuery(
  q: string,
  accessToken: string,
  maxPages = 5,
  orderBy = 'name'
): Promise<RawDriveItem[]> {
  const collected: RawDriveItem[] = [];
  let pageToken: string | undefined;
  let guard = 0;

  do {
    const params = new URLSearchParams({
      q,
      fields:
        'nextPageToken, files(id, name, mimeType, size, modifiedTime, webViewLink, shortcutDetails(targetId, targetMimeType))',
      pageSize: '100',
      orderBy,
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await driveFetchJson(`${DRIVE_API}?${params.toString()}`, accessToken);
    if (Array.isArray(data.files)) {
      collected.push(...data.files);
    }
    pageToken = data.nextPageToken;
    guard += 1;
  } while (pageToken && guard < maxPages);

  return collected;
}

async function listItemsInFolder(folderId: string, accessToken: string): Promise<RawDriveItem[]> {
  const safeId = folderId.replace(/'/g, '');
  const q = `'${safeId}' in parents and trashed = false`;
  return listItemsByQuery(q, accessToken, 5);
}

function resolveFolderTargetId(item: RawDriveItem): string | null {
  if (item.mimeType === FOLDER_MIME) return item.id;
  if (
    item.mimeType === SHORTCUT_MIME &&
    item.shortcutDetails?.targetId &&
    item.shortcutDetails?.targetMimeType === FOLDER_MIME
  ) {
    return item.shortcutDetails.targetId;
  }
  return null;
}

function isPdfItem(item: RawDriveItem): { isPdf: boolean; effectiveId: string } {
  const normalizedName = item.name.trim().toLowerCase();
  if (item.mimeType === 'application/pdf' || normalizedName.endsWith('.pdf')) {
    return { isPdf: true, effectiveId: item.id };
  }
  if (
    item.mimeType === SHORTCUT_MIME &&
    item.shortcutDetails?.targetId &&
    (item.shortcutDetails.targetMimeType === 'application/pdf' || normalizedName.endsWith('.pdf'))
  ) {
    return { isPdf: true, effectiveId: item.shortcutDetails.targetId };
  }
  return { isPdf: false, effectiveId: item.id };
}

function sortDrivePdfs(list: DrivePdfFile[]): DrivePdfFile[] {
  return list.sort((a, b) => {
    if (a.matchedTema !== null && b.matchedTema !== null) return a.matchedTema - b.matchedTema;
    if (a.matchedTema !== null) return -1;
    if (b.matchedTema !== null) return 1;
    return a.name.localeCompare(b.name, 'es');
  });
}

function mapRawItemsToBrowserItems(
  items: RawDriveItem[],
  source?: 'my_drive' | 'shared'
): DriveBrowserItem[] {
  const out: DriveBrowserItem[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const folderTarget = resolveFolderTargetId(item);
    if (folderTarget) {
      const key = `folder:${folderTarget}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: item.id,
        targetId: folderTarget,
        name: item.name,
        kind: 'folder',
        modifiedTime: item.modifiedTime,
        webViewLink: item.webViewLink,
        source,
      });
      continue;
    }

    const pdfCheck = isPdfItem(item);
    if (pdfCheck.isPdf) {
      const key = `pdf:${pdfCheck.effectiveId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: item.id,
        targetId: pdfCheck.effectiveId,
        name: item.name,
        kind: 'pdf',
        size: item.size,
        modifiedTime: item.modifiedTime,
        webViewLink: item.webViewLink,
        source,
        matchedTema: matchFilenameToTema(item.name),
      });
    }
  }

  return out;
}

/**
 * Lists folders and ALL PDF files (including tests, simulacros, and question banks) inside
 * "Mi unidad" root, "Compartido conmigo", or any specific Drive folder ID.
 */
export async function listDriveFolderContents(
  folderId: 'root' | 'shared' | string,
  accessToken: string
): Promise<DriveBrowserItem[]> {
  let q: string;
  let source: 'my_drive' | 'shared' | undefined;

  if (folderId === 'root') {
    q = `'root' in parents and trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = 'application/pdf' or mimeType = '${SHORTCUT_MIME}' or name contains '.pdf')`;
    source = 'my_drive';
  } else if (folderId === 'shared') {
    q = `sharedWithMe = true and trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = 'application/pdf' or mimeType = '${SHORTCUT_MIME}' or name contains '.pdf')`;
    source = 'shared';
  } else {
    const safeId = folderId.replace(/'/g, '');
    q = `'${safeId}' in parents and trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = 'application/pdf' or mimeType = '${SHORTCUT_MIME}' or name contains '.pdf')`;
  }

  const raw = await listItemsByQuery(q, accessToken, 3, 'folder,name');
  return sortDriveBrowserItems(mapRawItemsToBrowserItems(raw, source), 'folder');
}

/**
 * Searches PDFs across all of the user's Google Drive (ordered most recent first),
 * returning test/question-bank PDFs as well as study notes.
 */
export async function searchDrivePdfsByQuery(
  queryText: string,
  accessToken: string
): Promise<DriveBrowserItem[]> {
  const escaped = queryText.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const base = `trashed = false and (mimeType = 'application/pdf' or name contains '.pdf')`;
  const q = escaped ? `${base} and name contains '${escaped}'` : base;
  const raw = await listItemsByQuery(q, accessToken, 2, 'modifiedTime desc');
  const mapped = mapRawItemsToBrowserItems(raw).filter((item) => item.kind === 'pdf');
  return sortDriveBrowserItems(mapped, 'recent');
}

/**
 * Lists folders (and folder shortcuts) inside "Mi unidad" root AND "Compartido conmigo"
 * so the user can pick their exact study folder regardless of where it lives.
 */
export async function listMyDriveRootFolders(accessToken: string): Promise<DriveFolderOption[]> {
  const myDriveQuery = `'root' in parents and trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = '${SHORTCUT_MIME}')`;
  const sharedQuery = `sharedWithMe = true and trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = '${SHORTCUT_MIME}')`;

  const [myDriveRes, sharedRes] = await Promise.allSettled([
    listItemsByQuery(myDriveQuery, accessToken, 3),
    listItemsByQuery(sharedQuery, accessToken, 2),
  ]);

  if (myDriveRes.status === 'rejected' && sharedRes.status === 'rejected') {
    throw myDriveRes.reason;
  }

  const out: DriveFolderOption[] = [];
  const seen = new Set<string>();

  const pushItems = (items: RawDriveItem[], source: 'my_drive' | 'shared') => {
    for (const item of items) {
      const targetId = resolveFolderTargetId(item);
      if (!targetId || seen.has(targetId)) continue;
      seen.add(targetId);
      out.push({
        id: item.id,
        name: item.name,
        targetId,
        inMyDriveRoot: source === 'my_drive',
        source,
      });
    }
  };

  if (myDriveRes.status === 'fulfilled') pushItems(myDriveRes.value, 'my_drive');
  if (sharedRes.status === 'fulfilled') pushItems(sharedRes.value, 'shared');

  return out.sort((a, b) => {
    if (a.inMyDriveRoot !== b.inMyDriveRoot) return a.inMyDriveRoot ? -1 : 1;
    return a.name.localeCompare(b.name, 'es');
  });
}

/**
 * Searches all PDFs across the user's Google Drive (My Drive, Shared with me, Shared Drives).
 * Used both as an explicit user option and as an automatic fallback when the default folder
 * name doesn't match or contains no PDFs.
 */
export async function searchAllDrivePdfs(accessToken: string): Promise<DrivePdfFile[]> {
  const q = `trashed = false and (mimeType = 'application/pdf' or name contains '.pdf')`;
  const items = await listItemsByQuery(q, accessToken, 3);
  const seen = new Set<string>();
  const collected: DrivePdfFile[] = [];

  for (const item of items) {
    const check = isPdfItem(item);
    if (!check.isPdf || seen.has(check.effectiveId)) continue;
    seen.add(check.effectiveId);
    collected.push({
      id: check.effectiveId,
      name: item.name,
      mimeType: 'application/pdf',
      size: item.size,
      modifiedTime: item.modifiedTime,
      webViewLink: item.webViewLink,
      matchedTema: matchFilenameToTema(item.name),
    });
  }

  return sortDrivePdfs(collected);
}

function pickBestMatchingFolder(
  candidates: DriveFolderOption[],
  desiredName: string
): DriveFolderOption | null {
  if (candidates.length === 0) return null;
  const targetNorm = normalizeName(desiredName);

  // 1. Exact normalized match in Mi unidad root
  const exactRoot = candidates.find((c) => c.inMyDriveRoot && normalizeName(c.name) === targetNorm);
  if (exactRoot) return exactRoot;

  // 2. Exact normalized match anywhere
  const exactAny = candidates.find((c) => normalizeName(c.name) === targetNorm);
  if (exactAny) return exactAny;

  // 3. Contains both "temario" and "edupol"
  const bothWords = candidates.find((c) => {
    const n = normalizeName(c.name);
    return n.includes('temario') && n.includes('edupol');
  });
  if (bothWords) return bothWords;

  // 4. Contains "edupol"
  const edupolOnly = candidates.find((c) => normalizeName(c.name).includes('edupol'));
  if (edupolOnly) return edupolOnly;

  // 5. Contains "temario"
  const temarioOnly = candidates.find((c) => normalizeName(c.name).includes('temario'));
  if (temarioOnly) return temarioOnly;

  // 6. Contains "cnp", "policia", "oposicion", or "escala basica"
  const cnpFolder = candidates.find((c) => {
    const n = normalizeName(c.name);
    return (
      n.includes('cnp') ||
      n.includes('policia') ||
      n.includes('oposicion') ||
      n.includes('escala basica')
    );
  });
  if (cnpFolder) return cnpFolder;

  return null;
}

/**
 * Recursively scans a Drive folder (up to 4 levels deep, up to 120 subfolders)
 * resolving both real PDFs, subfolders, and Google Drive shortcuts.
 */
async function scanFolderRecursive(
  rootFolderId: string,
  rootFolderName: string,
  accessToken: string
): Promise<{ pdfs: DrivePdfFile[]; scannedFoldersCount: number }> {
  const visitedFolders = new Set<string>([rootFolderId]);
  const seenPdfIds = new Set<string>();
  const collected: DrivePdfFile[] = [];

  let currentLevel: Array<{ id: string; label: string }> = [
    { id: rootFolderId, label: rootFolderName },
  ];
  let scannedFoldersCount = 0;
  const MAX_DEPTH = 4;
  const MAX_FOLDERS = 120;
  const CONCURRENCY = 6;

  for (let depth = 0; depth < MAX_DEPTH && currentLevel.length > 0 && scannedFoldersCount < MAX_FOLDERS; depth++) {
    const nextLevel: Array<{ id: string; label: string }> = [];

    for (let i = 0; i < currentLevel.length && scannedFoldersCount < MAX_FOLDERS; i += CONCURRENCY) {
      const batch = currentLevel.slice(i, Math.min(i + CONCURRENCY, currentLevel.length));
      const results = await Promise.all(
        batch.map(async (folder) => {
          scannedFoldersCount += 1;
          const items = await listItemsInFolder(folder.id, accessToken);
          return { folder, items };
        })
      );

      for (const { folder, items } of results) {
        for (const item of items) {
          const pdfCheck = isPdfItem(item);
          if (pdfCheck.isPdf) {
            if (isQuestionBankOrTestPdf(item.name, folder.label)) {
              continue;
            }
            if (!seenPdfIds.has(pdfCheck.effectiveId)) {
              seenPdfIds.add(pdfCheck.effectiveId);
              // Match topic from filename first; fall back to parent folder name (e.g. "Tema 14 / apuntes.pdf")
              const matchedTema =
                matchFilenameToTema(item.name) ?? matchFilenameToTema(folder.label);
              collected.push({
                id: pdfCheck.effectiveId,
                name: item.name,
                mimeType: 'application/pdf',
                size: item.size,
                modifiedTime: item.modifiedTime,
                webViewLink: item.webViewLink,
                matchedTema,
                source: 'drive',
              });
            }
            continue;
          }

          const subFolderId = resolveFolderTargetId(item);
          if (subFolderId && !visitedFolders.has(subFolderId) && visitedFolders.size < MAX_FOLDERS) {
            visitedFolders.add(subFolderId);
            nextLevel.push({ id: subFolderId, label: item.name });
          }
        }
      }
    }

    currentLevel = nextLevel;
  }

  return { pdfs: sortDrivePdfs(collected), scannedFoldersCount };
}

/**
 * Finds "TEMARIO EDUPOL" (or a user-selected folderId, or all PDFs across Drive),
 * resolves shortcuts, scans nested subfolders recursively up to 4 levels deep,
 * and falls back automatically to searching all accessible PDFs in Drive if the
 * expected folder isn't found or has no PDFs.
 */
export async function fetchTemarioEdupolPdfs(
  accessToken: string,
  folderName = 'TEMARIO EDUPOL',
  preferredFolderId?: string | null
): Promise<{
  folderId: string | null;
  folderName: string;
  pdfs: DrivePdfFile[];
  scannedFoldersCount: number;
  rootFolders: DriveFolderOption[];
  usedGlobalFallback?: boolean;
}> {
  const rootFolders = await listMyDriveRootFolders(accessToken);

  // Direct global PDF mode requested by user
  if (preferredFolderId === ALL_DRIVE_PDFS_ID) {
    const globalPdfs = await searchAllDrivePdfs(accessToken);
    return {
      folderId: ALL_DRIVE_PDFS_ID,
      folderName: 'Todo Google Drive',
      pdfs: globalPdfs,
      scannedFoldersCount: 0,
      rootFolders,
      usedGlobalFallback: true,
    };
  }

  const findAutoTargetFolder = async (): Promise<DriveFolderOption | null> => {
    // Step 1: Check "Mi unidad" + "Compartido conmigo" folders directly
    let candidate = pickBestMatchingFolder(rootFolders, folderName);

    // Step 2: Search globally across My Drive & Shared folders/shortcuts
    if (!candidate) {
      const globalQuery =
        `trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = '${SHORTCUT_MIME}') ` +
        `and (name contains 'EDUPOL' or name contains 'Edupol' or name contains 'edupol' ` +
        `or name contains 'TEMARIO' or name contains 'Temario' or name contains 'temario' ` +
        `or name contains 'CNP' or name contains 'Policia' or name contains 'Policía' or name contains 'Oposicion' or name contains 'Oposición')`;
      const globalItems = await listItemsByQuery(globalQuery, accessToken, 2);
      const globalCandidates: DriveFolderOption[] = [];
      for (const item of globalItems) {
        const tId = resolveFolderTargetId(item);
        if (!tId) continue;
        globalCandidates.push({
          id: item.id,
          name: item.name,
          targetId: tId,
          inMyDriveRoot: false,
        });
      }
      candidate = pickBestMatchingFolder(globalCandidates, folderName);
    }
    return candidate;
  };

  let targetFolder: DriveFolderOption | null = null;
  let usedExplicitFolder = false;

  if (preferredFolderId) {
    const matchInRoot = rootFolders.find(
      (f) => f.targetId === preferredFolderId || f.id === preferredFolderId
    );
    targetFolder = matchInRoot || {
      id: preferredFolderId,
      targetId: preferredFolderId,
      name: folderName,
      inMyDriveRoot: false,
    };
    usedExplicitFolder = true;
  } else {
    targetFolder = await findAutoTargetFolder();
  }

  if (targetFolder) {
    try {
      const { pdfs, scannedFoldersCount } = await scanFolderRecursive(
        targetFolder.targetId,
        targetFolder.name,
        accessToken
      );
      if (pdfs.length > 0 || usedExplicitFolder) {
        return {
          folderId: targetFolder.targetId,
          folderName: targetFolder.name,
          pdfs,
          scannedFoldersCount,
          rootFolders,
        };
      }
    } catch (err) {
      // If a stale saved folder ID no longer exists in this Google account, recover automatically
      if (usedExplicitFolder && err instanceof Error && err.message === 'FOLDER_NOT_FOUND') {
        const recovered = await findAutoTargetFolder();
        if (recovered) {
          const { pdfs, scannedFoldersCount } = await scanFolderRecursive(
            recovered.targetId,
            recovered.name,
            accessToken
          );
          if (pdfs.length > 0) {
            return {
              folderId: recovered.targetId,
              folderName: recovered.name,
              pdfs,
              scannedFoldersCount,
              rootFolders,
            };
          }
        }
      } else {
        throw err;
      }
    }
  }

  // Never pull unrelated PDFs from across the whole Google Drive into Temario ("Ver tema")
  return {
    folderId: targetFolder?.targetId || null,
    folderName: targetFolder?.name || folderName,
    pdfs: [],
    scannedFoldersCount: 0,
    rootFolders,
  };
}

/**
 * Downloads a PDF from Google Drive using the in-memory Bearer token and returns raw bytes
 * suitable for rendering directly via PDF.js canvas (works inside sandboxed iframes & iOS).
 */
export async function fetchDrivePdfBytes(
  fileId: string,
  accessToken: string
): Promise<Uint8Array> {
  if (!/^[a-zA-Z0-9_-]{5,128}$/.test(fileId)) {
    throw new Error('Identificador de archivo inválido.');
  }
  const res = await fetch(
    `${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (res.status === 401 || res.status === 403) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`No se pudo descargar el PDF (${res.status}).`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Downloads a PDF from Google Drive using the in-memory Bearer token and returns a local Blob URL.
 */
export async function fetchDrivePdfBlobUrl(fileId: string, accessToken: string): Promise<string> {
  const bytes = await fetchDrivePdfBytes(fileId, accessToken);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const pdfBlob = new Blob([copy], { type: 'application/pdf' });
  return URL.createObjectURL(pdfBlob);
}
