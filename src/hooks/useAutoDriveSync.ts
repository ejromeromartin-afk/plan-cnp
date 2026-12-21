import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchTemarioEdupolPdfs } from '../lib/googleDrive';
import {
  listCachedDrivePdfMeta,
  precacheDrivePdfsInBackground,
  pruneCachedDrivePdfs,
} from '../lib/drivePdfCache';
import type { DriveTemarioIndex } from '../types/study';
import {
  DRIVE_BANK_AUTO_SYNC_INTERVAL_MS,
  DRIVE_TEMARIO_AUTO_SYNC_INTERVAL_MS,
} from '../utils/driveAutoSync';
import {
  buildDriveTemarioIndex,
  driveTemarioIndexToPdfFiles,
  shouldRunDriveAutoSync,
} from '../utils/driveTemarioSync';
import { isQuestionBankOrTestPdf } from '../utils/driveTopicMatcher';

const DRIVE_FOLDER_ID_STORAGE_KEY = 'plan_cnp_drive_folder_id';
const DRIVE_FOLDER_NAME_STORAGE_KEY = 'plan_cnp_drive_folder_name';

function readStoredDriveFolder(): { id: string | null; name: string } {
  try {
    const id = window.localStorage.getItem(DRIVE_FOLDER_ID_STORAGE_KEY) || null;
    const name = window.localStorage.getItem(DRIVE_FOLDER_NAME_STORAGE_KEY) || 'TEMARIO EDUPOL';
    return { id, name };
  } catch {
    return { id: null, name: 'TEMARIO EDUPOL' };
  }
}

interface UseAutoDriveSyncParams {
  driveAccessToken: string | null;
  driveTemarioIndex: DriveTemarioIndex | null | undefined;
  saveDriveTemarioIndex: (index: DriveTemarioIndex | null) => void;
  checkDriveBankInBackground: (force?: boolean) => Promise<boolean>;
  priorityTemas?: readonly number[];
  syncNonce?: number;
}

export interface UseAutoDriveSyncResult {
  cachedDriveFileIds: ReadonlySet<string>;
  driveAutoSyncing: boolean;
  drivePrecaching: boolean;
  markDriveFileCached: (fileId: string) => void;
}

/**
 * App-wide automatic background Drive synchronizer:
 * 1) Periodically & on-focus silently checks the Google Apps Script question bank
 *    so new questions land automatically without manual clicks.
 * 2) Whenever a Google Drive OAuth token is active, silently refreshes the linked
 *    TEMARIO EDUPOL folder index AND gently pre-caches the PDFs into IndexedDB so
 *    tapping any topic opens its PDF instantaneously (even after reloads or offline).
 */
export function useAutoDriveSync({
  driveAccessToken,
  driveTemarioIndex,
  saveDriveTemarioIndex,
  checkDriveBankInBackground,
  priorityTemas = [],
  syncNonce = 0,
}: UseAutoDriveSyncParams): UseAutoDriveSyncResult {
  const [cachedDriveFileIds, setCachedDriveFileIds] = useState<Set<string>>(() => new Set());
  const [driveAutoSyncing, setDriveAutoSyncing] = useState(false);
  const [drivePrecaching, setDrivePrecaching] = useState(false);

  const temarioIndexRef = useRef<DriveTemarioIndex | null | undefined>(driveTemarioIndex);
  temarioIndexRef.current = driveTemarioIndex;

  const priorityTemasRef = useRef<readonly number[]>(priorityTemas);
  priorityTemasRef.current = priorityTemas;

  const tokenRef = useRef<string | null>(driveAccessToken);
  tokenRef.current = driveAccessToken;

  const syncInFlightRef = useRef(false);
  const precacheAbortRef = useRef<AbortController | null>(null);
  const lastTemarioCheckIsoRef = useRef<string | null>(driveTemarioIndex?.lastSyncedAt || null);
  if (driveTemarioIndex?.lastSyncedAt) {
    lastTemarioCheckIsoRef.current = driveTemarioIndex.lastSyncedAt;
  }

  // Hydrate cached Drive PDF IDs from IndexedDB immediately on app boot
  useEffect(() => {
    let active = true;
    void listCachedDrivePdfMeta().then((metaMap) => {
      if (!active) return;
      setCachedDriveFileIds(new Set(Object.keys(metaMap)));
    });
    return () => {
      active = false;
    };
  }, []);

  const markDriveFileCached = useCallback((fileId: string) => {
    if (!fileId) return;
    setCachedDriveFileIds((prev) => {
      if (prev.has(fileId)) return prev;
      const next = new Set(prev);
      next.add(fileId);
      return next;
    });
  }, []);

  const startBackgroundPrecache = useCallback(
    (token: string, index: DriveTemarioIndex | null | undefined) => {
      if (!token || !index) return;
      const pdfs = driveTemarioIndexToPdfFiles(index);
      if (pdfs.length === 0) return;

      precacheAbortRef.current?.abort();
      const controller = new AbortController();
      precacheAbortRef.current = controller;
      setDrivePrecaching(true);

      const validIds = new Set(pdfs.map((p) => p.id));
      void pruneCachedDrivePdfs(validIds);

      void precacheDrivePdfsInBackground({
        files: pdfs,
        accessToken: token,
        priorityTemas: priorityTemasRef.current,
        signal: controller.signal,
        onFileCached: (meta) => {
          markDriveFileCached(meta.fileId);
        },
      }).finally(() => {
        if (precacheAbortRef.current === controller) {
          setDrivePrecaching(false);
        }
      });
    },
    [markDriveFileCached]
  );

  const runSilentTemarioSync = useCallback(
    async (force: boolean) => {
      const token = tokenRef.current;
      if (!token) return;
      if (syncInFlightRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const currentIndex = temarioIndexRef.current;
      const hasIndexedTopics = Boolean(
        currentIndex && Object.keys(currentIndex.topics || {}).length > 0
      );

      // Even if listing is within the throttle window, ensure any uncached PDFs are pre-cached
      const shouldList = shouldRunDriveAutoSync({
        lastSyncedAtIso: lastTemarioCheckIsoRef.current,
        force: force || !hasIndexedTopics,
        minIntervalMs: DRIVE_TEMARIO_AUTO_SYNC_INTERVAL_MS,
      });

      if (!shouldList) {
        startBackgroundPrecache(token, currentIndex);
        return;
      }

      syncInFlightRef.current = true;
      setDriveAutoSyncing(true);
      try {
        const storedFolder = readStoredDriveFolder();
        const folderId = currentIndex?.folderId || storedFolder.id || undefined;
        const folderName = currentIndex?.folderName || storedFolder.name || 'TEMARIO EDUPOL';

        const res = await fetchTemarioEdupolPdfs(token, folderId, folderName);
        const nowIso = new Date().toISOString();
        lastTemarioCheckIsoRef.current = nowIso;

        const cleanTemarioPdfs = res.pdfs.filter(
          (f) => !isQuestionBankOrTestPdf(f.name, f.relativePath)
        );

        let nextIndex = currentIndex ?? null;
        if (res.folderId) {
          const built = buildDriveTemarioIndex({
            folderId: res.folderId,
            folderName: res.folderName || folderName,
            pdfs: cleanTemarioPdfs,
            syncedAtIso: nowIso,
          });
          nextIndex = built;
          try {
            window.localStorage.setItem(DRIVE_FOLDER_ID_STORAGE_KEY, res.folderId);
            window.localStorage.setItem(
              DRIVE_FOLDER_NAME_STORAGE_KEY,
              res.folderName || folderName
            );
          } catch {
            // Ignore storage restrictions
          }
          saveDriveTemarioIndex(built);
        }

        if (nextIndex) {
          startBackgroundPrecache(token, nextIndex);
        }
      } catch {
        // Silent background failure: never disturb the user; cached PDFs remain 1-tap ready
      } finally {
        syncInFlightRef.current = false;
        setDriveAutoSyncing(false);
      }
    },
    [saveDriveTemarioIndex, startBackgroundPrecache]
  );

  // Trigger silent Temario sync + PDF pre-caching whenever Drive token becomes available
  useEffect(() => {
    if (!driveAccessToken) {
      precacheAbortRef.current?.abort();
      setDrivePrecaching(false);
      return;
    }
    void runSilentTemarioSync(false);
    return () => {
      precacheAbortRef.current?.abort();
    };
  }, [driveAccessToken, runSilentTemarioSync]);

  // Also pre-cache whenever the linked Drive index updates while a token is active
  useEffect(() => {
    if (!driveAccessToken || !driveTemarioIndex) return;
    startBackgroundPrecache(driveAccessToken, driveTemarioIndex);
  }, [driveAccessToken, driveTemarioIndex, startBackgroundPrecache]);

  // Respect explicit global sync trigger (syncNonce)
  useEffect(() => {
    if (syncNonce <= 0) return;
    void checkDriveBankInBackground(true);
    if (tokenRef.current) {
      void runSilentTemarioSync(true);
    }
  }, [syncNonce, checkDriveBankInBackground, runSilentTemarioSync]);

  // App-wide background triggers: tab focus/visibility, coming back online, and periodic intervals
  useEffect(() => {
    const triggerAll = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void checkDriveBankInBackground(false);
      if (tokenRef.current) {
        void runSilentTemarioSync(false);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerAll();
      }
    };
    const handleOnline = () => {
      triggerAll();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    const bankTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkDriveBankInBackground(false);
      }
    }, DRIVE_BANK_AUTO_SYNC_INTERVAL_MS);

    const temarioTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && tokenRef.current) {
        void runSilentTemarioSync(false);
      }
    }, DRIVE_TEMARIO_AUTO_SYNC_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(bankTimer);
      window.clearInterval(temarioTimer);
    };
  }, [checkDriveBankInBackground, runSilentTemarioSync]);

  return {
    cachedDriveFileIds,
    driveAutoSyncing,
    drivePrecaching,
    markDriveFileCached,
  };
}
