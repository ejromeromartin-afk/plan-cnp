import type { DriveTemarioIndex, DriveTemarioTopicEntry } from '../types/study';
import {
  isQuestionBankOrTestPdf,
  matchPathToTema,
  type DrivePdfFile,
} from './driveTopicMatcher';

export const DRIVE_AUTO_SYNC_INTERVAL_MS = 3 * 60 * 1000;

export type DriveSyncStatusMode = 'syncing' | 'active' | 'reconnect' | 'none';

export interface DriveSyncStatusInfo {
  mode: DriveSyncStatusMode;
  label: string;
}

function parseIsoMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function clipStr(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

/**
 * Decides whether a background Drive sync should execute right now.
 * Manual triggers pass `force: true` to bypass the throttle window.
 */
export function shouldRunDriveAutoSync(params: {
  lastSyncedAtIso?: string | null;
  nowMs?: number;
  force?: boolean;
  minIntervalMs?: number;
}): boolean {
  if (params.force) return true;
  const nowMs = params.nowMs ?? Date.now();
  const minIntervalMs = params.minIntervalMs ?? DRIVE_AUTO_SYNC_INTERVAL_MS;
  const lastMs = parseIsoMs(params.lastSyncedAtIso);
  if (!lastMs) return true;
  return nowMs - lastMs >= minIntervalMs;
}

/**
 * Builds a clean, Firestore-ready Drive Temario index from listed Drive PDFs.
 * Excludes test/question-bank PDFs and prefers the newest `modifiedTime` per topic (1..45).
 */
export function buildDriveTemarioIndex(params: {
  folderId: string;
  folderName: string;
  pdfs: DrivePdfFile[];
  syncedAtIso?: string;
}): DriveTemarioIndex {
  const folderId = clipStr(params.folderId, 160);
  const folderName = clipStr(params.folderName || 'Carpeta de Drive', 160) || 'Carpeta de Drive';
  const lastSyncedAt = clipStr(params.syncedAtIso || new Date().toISOString(), 40);

  const topics: Record<string, DriveTemarioTopicEntry> = {};

  for (const file of params.pdfs) {
    if (!file || typeof file.id !== 'string' || typeof file.name !== 'string') continue;
    if (isQuestionBankOrTestPdf(file.name, file.relativePath)) continue;

    const tema = file.matchedTema ?? matchPathToTema(file.name, file.relativePath);
    if (!tema || !Number.isInteger(tema) || tema < 1 || tema > 45) continue;

    const key = String(tema);
    const candidate: DriveTemarioTopicEntry = {
      fileId: clipStr(file.id, 200),
      name: clipStr(file.name, 240),
      ...(file.modifiedTime ? { modifiedTime: clipStr(file.modifiedTime, 60) } : {}),
      ...(file.webViewLink ? { webViewLink: clipStr(file.webViewLink, 500) } : {}),
      ...(file.size ? { size: clipStr(file.size, 40) } : {}),
    };
    if (!candidate.fileId || !candidate.name) continue;

    const existing = topics[key];
    if (!existing) {
      topics[key] = candidate;
      continue;
    }

    const candMs = parseIsoMs(candidate.modifiedTime);
    const prevMs = parseIsoMs(existing.modifiedTime);
    if (candMs > prevMs) {
      topics[key] = candidate;
    }
  }

  return {
    folderId,
    folderName,
    lastSyncedAt,
    topics,
  };
}

/**
 * Validates and trims any unknown persisted value (Firestore or localStorage)
 * into a strict `DriveTemarioIndex` or `null`.
 */
export function sanitizeDriveTemarioIndex(raw: unknown): DriveTemarioIndex | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const folderId = clipStr(obj.folderId, 160);
  if (!folderId) return null;
  const folderName = clipStr(obj.folderName, 160) || 'Carpeta de Drive';
  const lastSyncedAt = clipStr(obj.lastSyncedAt, 40) || '';

  const topics: Record<string, DriveTemarioTopicEntry> = {};
  const rawTopics = obj.topics;
  if (rawTopics && typeof rawTopics === 'object' && !Array.isArray(rawTopics)) {
    for (const [k, v] of Object.entries(rawTopics as Record<string, unknown>)) {
      const temaNum = Number(k);
      if (!Number.isInteger(temaNum) || temaNum < 1 || temaNum > 45) continue;
      if (String(temaNum) !== k) continue;
      if (!v || typeof v !== 'object') continue;
      const entry = v as Record<string, unknown>;
      const fileId = clipStr(entry.fileId, 200);
      const name = clipStr(entry.name, 240);
      if (!fileId || !name) continue;
      const modifiedTime = clipStr(entry.modifiedTime, 60);
      const webViewLink = clipStr(entry.webViewLink, 500);
      const size = clipStr(entry.size, 40);
      topics[k] = {
        fileId,
        name,
        ...(modifiedTime ? { modifiedTime } : {}),
        ...(webViewLink ? { webViewLink } : {}),
        ...(size ? { size } : {}),
      };
    }
  }

  return {
    folderId,
    folderName,
    lastSyncedAt,
    topics,
  };
}

/**
 * Hydrates UI `DrivePdfFile[]` immediately from a Firestore/localStorage `DriveTemarioIndex`
 * so all devices see linked topics without waiting for a fresh Drive API listing.
 */
export function driveTemarioIndexToPdfFiles(index: DriveTemarioIndex | null | undefined): DrivePdfFile[] {
  if (!index || !index.topics) return [];
  const list: DrivePdfFile[] = [];

  for (const [temaStr, entry] of Object.entries(index.topics)) {
    const tema = Number(temaStr);
    if (!Number.isInteger(tema) || tema < 1 || tema > 45) continue;
    if (!entry?.fileId || !entry?.name) continue;
    list.push({
      id: entry.fileId,
      name: entry.name,
      mimeType: 'application/pdf',
      size: entry.size,
      modifiedTime: entry.modifiedTime,
      webViewLink: entry.webViewLink,
      matchedTema: tema,
      source: 'drive',
    });
  }

  list.sort((a, b) => (a.matchedTema ?? 99) - (b.matchedTema ?? 99));
  return list;
}

/**
 * Formats the discrete sync status badge for the linked Drive Temario bar.
 */
export function formatDriveSyncStatus(params: {
  hasLinkedFolder: boolean;
  hasToken: boolean;
  tokenExpired?: boolean;
  lastSyncedAtIso?: string | null;
  loading?: boolean;
  timeZone?: string;
}): DriveSyncStatusInfo {
  if (params.loading) {
    return { mode: 'syncing', label: 'Sincronizando Drive…' };
  }
  if (!params.hasLinkedFolder) {
    return { mode: 'none', label: '' };
  }
  if (params.hasToken && !params.tokenExpired) {
    const ms = parseIsoMs(params.lastSyncedAtIso);
    if (ms > 0) {
      const hhmm = new Date(ms).toLocaleTimeString('es-ES', {
        hour: '2-digit',
        minute: '2-digit',
        ...(params.timeZone ? { timeZone: params.timeZone } : {}),
      });
      return { mode: 'active', label: `Auto-sync activo · ${hhmm}` };
    }
    return { mode: 'active', label: 'Auto-sync activo' };
  }
  return { mode: 'reconnect', label: 'Reconectar Drive para actualizar' };
}
