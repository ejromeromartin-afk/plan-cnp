import type { DrivePdfFile } from './driveTopicMatcher';

/** Minimum interval between silent background checks of the Drive Apps Script question bank. */
export const DRIVE_BANK_AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;

/** Minimum interval between silent background listings of the linked Google Drive Temario folder. */
export const DRIVE_TEMARIO_AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000;

/** Skip background pre-caching for individual PDFs larger than 30 MB to protect browser quota. */
export const MAX_PRECACHE_PDF_BYTES = 30 * 1024 * 1024;

export interface CachedDrivePdfMeta {
  fileId: string;
  name: string;
  modifiedTime: string | null;
  size: string | null;
  matchedTema: number | null;
  cachedAt: number;
  byteLength: number;
}

function parseIsoMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function parseByteSize(size?: string | null): number | null {
  if (!size || typeof size !== 'string') return null;
  const parsed = Number(size.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Decides whether a silent background sync of the Drive Apps Script question bank should run now.
 */
export function shouldRunDriveBankAutoSync(params: {
  lastCheckedAtMs: number;
  nowMs?: number;
  isOnline?: boolean;
  inFlight?: boolean;
  force?: boolean;
  minIntervalMs?: number;
}): boolean {
  if (params.inFlight) return false;
  if (params.isOnline === false) return false;
  if (params.force) return true;
  const nowMs = params.nowMs ?? Date.now();
  const minIntervalMs = params.minIntervalMs ?? DRIVE_BANK_AUTO_SYNC_INTERVAL_MS;
  if (!params.lastCheckedAtMs || params.lastCheckedAtMs <= 0) return true;
  return nowMs - params.lastCheckedAtMs >= minIntervalMs;
}

/**
 * Determines whether a Google Drive PDF needs to be downloaded (not yet cached locally,
 * or Drive has a newer `modifiedTime` than the locally cached copy).
 */
export function needsDrivePdfDownload(
  cached: Pick<CachedDrivePdfMeta, 'modifiedTime' | 'byteLength'> | null | undefined,
  remote: Pick<DrivePdfFile, 'modifiedTime' | 'size' | 'source' | 'id'>
): boolean {
  if (remote.source === 'local' || remote.id.startsWith('local_')) {
    return false;
  }
  if (!cached || cached.byteLength <= 0) {
    return true;
  }

  const remoteMs = parseIsoMs(remote.modifiedTime);
  const cachedMs = parseIsoMs(cached.modifiedTime);

  if (remoteMs > 0 && cachedMs > 0) {
    return remoteMs > cachedMs;
  }

  // If remote reports a modifiedTime and cached didn't record one, refresh once to align timestamps.
  if (remoteMs > 0 && cachedMs === 0) {
    return true;
  }

  // Fallback when timestamps are unavailable: check reported byte size delta.
  const remoteBytes = parseByteSize(remote.size);
  if (remoteBytes !== null && cached.byteLength > 0 && remoteBytes !== cached.byteLength) {
    return true;
  }

  return false;
}

/**
 * Selects and prioritizes Drive Temario PDFs that should be pre-cached into IndexedDB
 * in the background so tapping any topic opens its PDF instantaneously (even offline
 * or after the in-memory OAuth token expires).
 *
 * Priority order:
 * 1. Topics in `priorityTemas` (e.g. today's planned topic and upcoming weekly topics)
 * 2. Uncached PDFs before stale updates (so every topic becomes 1-tap ready ASAP)
 * 3. Ascending official topic number (Tema 1 -> Tema 45)
 */
export function selectDrivePdfsToPrecache(params: {
  files: readonly DrivePdfFile[];
  cachedMetaMap: Readonly<Record<string, CachedDrivePdfMeta>>;
  priorityTemas?: readonly number[];
  maxFileBytes?: number;
}): DrivePdfFile[] {
  const maxFileBytes = params.maxFileBytes ?? MAX_PRECACHE_PDF_BYTES;
  const priorityIndex = new Map<number, number>();
  (params.priorityTemas ?? []).forEach((tema, idx) => {
    if (Number.isInteger(tema) && tema >= 1 && tema <= 45 && !priorityIndex.has(tema)) {
      priorityIndex.set(tema, idx);
    }
  });

  const seenIds = new Set<string>();
  const candidates: Array<{
    file: DrivePdfFile;
    priorityRank: number;
    isUncached: boolean;
    temaOrder: number;
  }> = [];

  for (const file of params.files) {
    if (!file || !file.id || seenIds.has(file.id)) continue;
    if (file.source === 'local' || file.id.startsWith('local_')) continue;
    seenIds.add(file.id);

    const declaredSize = parseByteSize(file.size);
    if (declaredSize !== null && declaredSize > maxFileBytes) {
      continue;
    }

    const cached = params.cachedMetaMap[file.id];
    if (!needsDrivePdfDownload(cached, file)) {
      continue;
    }

    const tema = typeof file.matchedTema === 'number' ? file.matchedTema : 999;
    const pRank = priorityIndex.has(tema) ? priorityIndex.get(tema)! : Number.MAX_SAFE_INTEGER;

    candidates.push({
      file,
      priorityRank: pRank,
      isUncached: !cached,
      temaOrder: tema,
    });
  }

  candidates.sort((a, b) => {
    if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
    if (a.isUncached !== b.isUncached) return a.isUncached ? -1 : 1;
    if (a.temaOrder !== b.temaOrder) return a.temaOrder - b.temaOrder;
    return a.file.name.localeCompare(b.file.name, 'es');
  });

  return candidates.map((c) => c.file);
}
