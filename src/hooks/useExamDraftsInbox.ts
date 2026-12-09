import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  normalizeExternalExamDraft,
  sortPendingExamDrafts,
  type ExternalExamDraft,
} from '../utils/examDraftInbox';

const PREVIEW_DRAFTS_KEY = 'plan_cnp_exam_drafts_preview_v1';

function readPreviewDraftsFromStorage(): ExternalExamDraft[] {
  try {
    const raw = window.localStorage.getItem(PREVIEW_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const normalized: ExternalExamDraft[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const draft = normalizeExternalExamDraft(String(rec.id || rec.fileId || ''), rec);
      if (draft) normalized.push(draft);
    }
    return sortPendingExamDrafts(normalized);
  } catch {
    return [];
  }
}

function updatePreviewDraftStatusInStorage(
  draftId: string,
  nextStatus: 'IMPORTADO' | 'DESCARTADO'
): ExternalExamDraft[] {
  try {
    const raw = window.localStorage.getItem(PREVIEW_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const updated = parsed.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id || rec.fileId || '');
      if (id === draftId) {
        return { ...rec, estado: nextStatus };
      }
      return rec;
    });
    window.localStorage.setItem(PREVIEW_DRAFTS_KEY, JSON.stringify(updated));
    return readPreviewDraftsFromStorage();
  } catch {
    return [];
  }
}

/**
 * Firestore automatic reads for `borradores_examenes` are intentionally disabled so the app
 * never consumes Firebase free-tier quota for drafts; the question bank now syncs directly
 * from the Google Apps Script endpoint into IndexedDB.
 */
export function useExamDraftsInbox(_user: User | null, authReady: boolean) {
  const [pendingDrafts, setPendingDrafts] = useState<ExternalExamDraft[]>([]);
  const [loading] = useState(false);
  const [updatingDraftId, setUpdatingDraftId] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady) return;
    setPendingDrafts(readPreviewDraftsFromStorage());
  }, [authReady]);

  const markDraftStatus = useCallback(
    async (
      draftId: string,
      nextStatus: 'IMPORTADO' | 'DESCARTADO'
    ): Promise<boolean> => {
      if (!draftId) return false;
      setUpdatingDraftId(draftId);
      try {
        setPendingDrafts(updatePreviewDraftStatusInStorage(draftId, nextStatus));
        return true;
      } finally {
        setUpdatingDraftId(null);
      }
    },
    []
  );

  return {
    pendingDrafts,
    loading,
    updatingDraftId,
    markDraftStatus,
  };
}

