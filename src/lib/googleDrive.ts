import { matchFilenameToTema, type DrivePdfFile } from '../utils/driveTopicMatcher';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

export interface DriveFolderOption {
  id: string;
  name: string;
  targetId: string;
  inMyDriveRoot: boolean;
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
  error?: { message?: string; code?: number };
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
    if (res.status === 401 || res.status === 403) {
      throw new Error('AUTH_EXPIRED');
    }
    throw new Error(data.error?.message || `Error Google Drive (${res.status})`);
  }
  return data;
}

async function listItemsByQuery(q: string, accessToken: string, maxPages = 5): Promise<RawDriveItem[]> {
  const collected: RawDriveItem[] = [];
  let pageToken: string | undefined;
  let guard = 0;

  do {
    const params = new URLSearchParams({
      q,
      fields:
        'nextPageToken, files(id, name, mimeType, size, modifiedTime, webViewLink, shortcutDetails(targetId, targetMimeType))',
      pageSize: '100',
      orderBy: 'name',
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
  if (item.mimeType === 'application/pdf' || item.name.toLowerCase().endsWith('.pdf')) {
    return { isPdf: true, effectiveId: item.id };
  }
  if (
    item.mimeType === SHORTCUT_MIME &&
    item.shortcutDetails?.targetId &&
    (item.shortcutDetails.targetMimeType === 'application/pdf' || item.name.toLowerCase().endsWith('.pdf'))
  ) {
    return { isPdf: true, effectiveId: item.shortcutDetails.targetId };
  }
  return { isPdf: false, effectiveId: item.id };
}

/**
 * Lists folders (and folder shortcuts) directly inside "Mi unidad" ('root' in parents)
 * so the user can pick or confirm their exact folder if needed.
 */
export async function listMyDriveRootFolders(accessToken: string): Promise<DriveFolderOption[]> {
  const q = `'root' in parents and trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = '${SHORTCUT_MIME}')`;
  const items = await listItemsByQuery(q, accessToken, 3);
  const out: DriveFolderOption[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const targetId = resolveFolderTargetId(item);
    if (!targetId || seen.has(targetId)) continue;
    seen.add(targetId);
    out.push({
      id: item.id,
      name: item.name,
      targetId,
      inMyDriveRoot: true,
    });
  }

  return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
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

  collected.sort((a, b) => {
    if (a.matchedTema !== null && b.matchedTema !== null) return a.matchedTema - b.matchedTema;
    if (a.matchedTema !== null) return -1;
    if (b.matchedTema !== null) return 1;
    return a.name.localeCompare(b.name, 'es');
  });

  return { pdfs: collected, scannedFoldersCount };
}

/**
 * Finds "G:\Mi unidad\TEMARIO EDUPOL" (or a user-selected folderId) in Google Drive,
 * resolves shortcuts, scans nested subfolders recursively up to 4 levels deep,
 * and returns all PDFs plus root folders from "Mi unidad" for manual selection if needed.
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
}> {
  const rootFolders = await listMyDriveRootFolders(accessToken);

  let targetFolder: DriveFolderOption | null = null;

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
  } else {
    // Step 1: Check "Mi unidad" root folders directly (G:\Mi unidad\TEMARIO EDUPOL)
    targetFolder = pickBestMatchingFolder(rootFolders, folderName);

    // Step 2: If not at root level, search globally across My Drive & Shared folders/shortcuts
    if (!targetFolder) {
      const globalQuery =
        `trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType = '${SHORTCUT_MIME}') ` +
        `and (name contains 'EDUPOL' or name contains 'Edupol' or name contains 'edupol' or name contains 'TEMARIO' or name contains 'Temario')`;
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
      targetFolder = pickBestMatchingFolder(globalCandidates, folderName);
    }
  }

  if (!targetFolder) {
    return {
      folderId: null,
      folderName,
      pdfs: [],
      scannedFoldersCount: 0,
      rootFolders,
    };
  }

  const { pdfs, scannedFoldersCount } = await scanFolderRecursive(
    targetFolder.targetId,
    targetFolder.name,
    accessToken
  );

  return {
    folderId: targetFolder.targetId,
    folderName: targetFolder.name,
    pdfs,
    scannedFoldersCount,
    rootFolders,
  };
}

/**
 * Downloads a PDF from Google Drive using the in-memory Bearer token and returns a local Blob URL
 * suitable for rendering directly inside an embedded <iframe> PDF reader.
 */
export async function fetchDrivePdfBlobUrl(fileId: string, accessToken: string): Promise<string> {
  if (!/^[a-zA-Z0-9_-]{5,128}$/.test(fileId)) {
    throw new Error('Identificador de archivo inválido.');
  }
  const res = await fetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`No se pudo descargar el PDF (${res.status}).`);
  }
  const blob = await res.blob();
  const pdfBlob = new Blob([blob], { type: 'application/pdf' });
  return URL.createObjectURL(pdfBlob);
}
